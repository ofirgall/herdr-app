/** What the Space screen and the space, tab, group and machine sheets read: one machine's tree, found by id. */
import type { MachineSession, SpaceInfo, TabInfo } from "../../core";
import { gitSource } from "../git";
import { useSubscription } from "../hooks";
import { usePhoneLayout } from "../phone-layout";
import { useServices } from "../services";
import { useTree } from "../use-tree";
import type { GroupNode, MachineNode, MoreNode, PendingNode, SpaceNode, Tree } from "../../model/tree-types";

type SN = SpaceNode | PendingNode;

/** Where a space sits in the (phone-ordered) tree. */
export interface Where {
  machine?: MachineNode;
  /** The tree's node for the space (absent when it is nested deeper than the tree draws). */
  node?: SN;
  group?: GroupNode;
  /** The worktree it hangs under. */
  parent?: SN;
  /** The top space of its family. */
  root?: SN;
  /** In a "+N more" row: minimized on the computer or on the phone. */
  minimized: boolean;
}

export function locateSpace(tree: Tree, spaceId: string, machineId?: string): Where {
  let out: Where | undefined;
  const space = (n: SN, m: MachineNode, group: GroupNode | undefined, parent: SN | undefined, root: SN | undefined, minimized: boolean) => {
    if (out) return;
    if (n.id === spaceId && (!machineId || n.machineId === machineId)) { out = { machine: m, node: n, ...(group ? { group } : {}), ...(parent ? { parent } : {}), ...(root && root !== n ? { root } : {}), minimized }; return; }
    for (const c of n.children) {
      if (c.kind === "space" || c.kind === "pending") space(c, m, group, n, root ?? n, minimized);
      else if (c.kind === "more") more(c, m, group, n, root ?? n);
    }
  };
  const more = (n: MoreNode, m: MachineNode, group: GroupNode | undefined, parent: SN | undefined, root: SN | undefined) => {
    for (const i of n.items) {
      if (i.kind === "group") { for (const c of i.children) listItem(c, m, i, undefined, undefined, true); } else space(i, m, group, parent, root, true);
    }
  };
  const listItem = (c: SN | MoreNode | GroupNode | { kind: string }, m: MachineNode, group: GroupNode | undefined, parent: SN | undefined, root: SN | undefined, minimized: boolean) => {
    if (c.kind === "space" || c.kind === "pending") space(c as SN, m, group, parent, root, minimized);
    else if (c.kind === "more") more(c as MoreNode, m, group, parent, root);
    else if (c.kind === "group") for (const k of (c as GroupNode).children) listItem(k, m, c as GroupNode, undefined, undefined, minimized);
  };
  for (const m of tree.machines) {
    if (machineId && m.machineId !== machineId) continue;
    for (const c of m.children) listItem(c, m, undefined, undefined, undefined, false);
  }
  return out ?? { minimized: false };
}

/** A group of one stored machine by its id (`""`, `null` or "ungrouped": Ungrouped), with its machine and whether it sits in "+N more groups". */
export function locateGroup(tree: Tree, machineId: string, groupId: string | null): { machine: MachineNode; group: GroupNode } | undefined {
  const ungrouped = !groupId || groupId === "ungrouped";
  for (const m of tree.machines) {
    if (m.machineId !== machineId) continue;
    for (const c of m.children) {
      if (c.kind === "group" && (ungrouped ? c.ungrouped : c.id === groupId)) return { machine: m, group: c };
      if (c.kind === "more") for (const i of c.items) if (i.kind === "group" && (ungrouped ? i.ungrouped : i.id === groupId)) return { machine: m, group: i };
    }
  }
  return undefined;
}

/** The groups of a machine as the phone shows them (not Ungrouped), the visible ones in order, then the minimized ones. */
export function groupsOfMachine(m: MachineNode | undefined): GroupNode[] {
  if (!m) return [];
  const shown = m.children.filter((c): c is GroupNode => c.kind === "group" && !c.ungrouped);
  const hidden = m.children.flatMap((c) => (c.kind === "more" ? c.items.filter((i): i is GroupNode => i.kind === "group") : []));
  return [...shown, ...hidden];
}

export interface SpaceData {
  session: MachineSession | undefined;
  /** The layout's space, when the computer has adopted it. */
  space: SpaceInfo | undefined;
  /** The tree's card for it at depth 0, agents and review rows included, whether or not folded on the phone. */
  node: SN | undefined;
  where: Where;
  tree: Tree;
}

/** The space `spaceId` of the stored machine `machineId`. Re-renders on every change of the machines or the phone's layout. */
export function useSpaceData(machineId: string, spaceId: string): SpaceData {
  const { machines } = useServices();
  useSubscription(machines);
  const session = machines.get(machineId);
  const sources = session ? [session] : [];
  const layout = usePhoneLayout();
  const rooted = useTree(sources, { root: spaceId, layout, git: gitSource.value }).rooted;
  const tree = useTree(sources, { layout, git: gitSource.value });
  const where = locateSpace(tree, spaceId, machineId);
  const space = session?.state.layout.spaces.find((s) => s.id === spaceId);
  return { session, space, node: rooted, where, tree };
}

export function useTreeOf(machineId: string): { session: MachineSession | undefined; tree: Tree } {
  const { machines } = useServices();
  useSubscription(machines);
  const session = machines.get(machineId);
  const layout = usePhoneLayout();
  return { session, tree: useTree(session ? [session] : [], { layout, git: gitSource.value }) };
}

/** The tab with the order number the screens show (1-based). */
export function tabOf(space: SpaceInfo | undefined, tabId: string): { tab: TabInfo; number: number } | undefined {
  const i = space?.tabs.findIndex((t) => t.id === tabId) ?? -1;
  return i < 0 ? undefined : { tab: space!.tabs[i]!, number: i + 1 };
}
