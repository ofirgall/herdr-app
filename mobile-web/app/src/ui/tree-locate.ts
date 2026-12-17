/** Finding an agent in the Spaces tree (pure; "Show in Spaces"). */
import type { AgentNode, MachineNode, PendingNode, SpaceNode, Tree, TreeNode } from "../model/tree-types";

export interface Located {
  /** The card holding the agent. */
  space: SpaceNode | PendingNode;
  /** Keys from the machine down to the card (a "more" row between when the card is minimized). */
  path: string[];
}

function inSpace(s: SpaceNode | PendingNode, machineId: string, address: string, path: string[]): Located | null {
  const here = [...path, s.key];
  if (s.rows.some((r) => r.kind === "agent" && r.machineId === machineId && r.address === address)) return { space: s, path: here };
  for (const c of s.children) {
    if (c.kind === "space" || c.kind === "pending") {
      const r = inSpace(c, machineId, address, here);
      if (r) return r;
    } else if (c.kind === "more") {
      for (const it of c.items) if (it.kind !== "group") { const r = inSpace(it, machineId, address, [...here, c.key]); if (r) return r; }
    }
  }
  return null;
}

/** Searches a tree built with nothing folded. */
export function locateAgent(tree: Tree, machineId: string, address: string): Located | null {
  const search = (m: MachineNode): Located | null => {
    for (const c of m.children) {
      if (c.kind === "space" || c.kind === "pending") { const r = inSpace(c, machineId, address, [m.key]); if (r) return r; }
      else if (c.kind === "group") {
        for (const s of c.children) {
          if (s.kind === "space" || s.kind === "pending") { const r = inSpace(s, machineId, address, [m.key, c.key]); if (r) return r; }
          else if (s.kind === "more") for (const it of s.items) if (it.kind !== "group") { const r = inSpace(it, machineId, address, [m.key, c.key, s.key]); if (r) return r; }
        }
      } else if (c.kind === "more") {
        for (const it of c.items) if (it.kind !== "group") { const r = inSpace(it, machineId, address, [m.key, c.key]); if (r) return r; }
      }
    }
    return null;
  };
  if (tree.rooted) return inSpace(tree.rooted, machineId, address, []);
  for (const m of tree.machines) { const r = search(m); if (r) return r; }
  return null;
}

/** Every node key a tree draws. */
export function visibleKeys(tree: Tree): Set<string> {
  const out = new Set<string>();
  const walk = (n: TreeNode): void => {
    out.add(n.key);
    switch (n.kind) {
      case "machine": case "group": n.children.forEach(walk); break;
      case "space": case "pending":
        for (const r of n.rows) out.add(r.kind === "agent" ? `agent:${r.machineId}/${r.address}` : r.key);
        n.children.forEach(walk);
        break;
      default: break;
    }
  };
  tree.machines.forEach(walk);
  if (tree.rooted) walk(tree.rooted);
  return out;
}

/** The agent's own row key when drawn, else the deepest drawn ancestor's key. */
export function flashTarget(visible: Tree, found: Located, machineId: string, address: string): { agent?: string; key?: string } {
  const keys = visibleKeys(visible);
  if (keys.has(`agent:${machineId}/${address}`)) return { agent: `${machineId}/${address}` };
  for (let i = found.path.length - 1; i >= 0; i--) if (keys.has(found.path[i]!)) return { key: found.path[i]! };
  return {};
}

/** Every agent of a tree by `machineId/address`, minimized spaces included (build the tree with nothing folded). */
export function agentNodes(tree: Tree): Map<string, AgentNode> {
  const out = new Map<string, AgentNode>();
  const space = (s: SpaceNode | PendingNode): void => {
    for (const r of s.rows) if (r.kind === "agent") out.set(`${r.machineId}/${r.address}`, r);
    for (const c of s.children) {
      if (c.kind === "space" || c.kind === "pending") space(c);
      else if (c.kind === "more") for (const it of c.items) if (it.kind !== "group") space(it);
    }
  };
  const any = (n: TreeNode): void => {
    if (n.kind === "machine" || n.kind === "group") n.children.forEach(any);
    else if (n.kind === "space" || n.kind === "pending") space(n);
    else if (n.kind === "more") for (const it of n.items) if (it.kind === "group") any(it); else space(it);
  };
  tree.machines.forEach(any);
  if (tree.rooted) space(tree.rooted);
  return out;
}
