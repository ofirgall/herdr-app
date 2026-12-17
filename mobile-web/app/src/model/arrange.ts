/**
 * The Arrange screen's rows and what a drag does (ux-spec 5.9): the phone tree flattened to one line per
 * machine, group and space, and the changes a drop makes. Pure; the screen only draws and listens.
 */
import type { Op } from "../layout-overrides/types";
import type { GroupNode, MachineNode, PendingNode, SpaceNode, Tree } from "./tree-types";

export interface MachineRow { kind: "machine"; key: string; scope: string; machineId: string; name: string; via?: string }

export interface GroupRow {
  kind: "group";
  key: string;
  scope: string;
  /** Null: Ungrouped. */
  id: string | null;
  name: string;
  phone: boolean;
  /** Minimized now (the computer's or this phone's). */
  minimized: boolean;
  /** The computer minimized it. */
  onComputer: boolean;
  /** Changed on this phone (name, place, hidden). */
  changed: boolean;
  spaces: number;
}

export interface SpaceRow {
  kind: "space";
  key: string;
  scope: string;
  id: string;
  name: string;
  /** Null: Ungrouped (or the machine has no groups). */
  group: string | null;
  /** The computer's group for it, null: Ungrouped. */
  baseGroup: string | null;
  minimized: boolean;
  /** The computer minimized it. */
  onComputer: boolean;
  pinned: boolean;
  /** Nested worktrees, which move with it. */
  worktrees: number;
  changed: boolean;
  /** "from Ungrouped", "pinned", ... */
  note?: string;
}

export type ArrangeRow = MachineRow | GroupRow | SpaceRow;

const countNested = (n: SpaceNode | PendingNode): number => {
  let c = 0;
  for (const k of n.children) if (k.kind === "space" || k.kind === "pending") c += 1 + countNested(k);
  return c;
};

const scopeOf = (m: MachineNode): string => (m.machine ? `${m.machineId}>${m.machine}` : m.machineId);

/**
 * One line per machine, group and space of a `flat` tree, in drawn order. `base` is the same tree without
 * the phone's changes (what the computer has) and `ops` are the stored changes by scope: rows the changes
 * touch say so.
 */
export function arrangeRows(tree: Tree, base: Tree, ops: Readonly<Record<string, readonly Op[]>> = {}): ArrangeRow[] {
  const baseGroup = new Map<string, string | null>();
  const baseGroupName = new Map<string | null, string>();
  const baseMin = new Map<string, boolean>();
  for (const m of base.machines) {
    for (const c of m.children) {
      const spaces = c.kind === "group" ? c.children : [c];
      if (c.kind === "group") baseGroupName.set(`${m.key}|${c.id}`, c.name);
      for (const s of spaces) if (s.kind === "space" || s.kind === "pending") { baseGroup.set(s.id, c.kind === "group" ? c.id : null); baseMin.set(s.id, !!s.minimized); }
      if (c.kind === "group") baseMin.set(`g:${c.id}`, c.minimized);
    }
  }
  const out: ArrangeRow[] = [];
  for (const m of tree.machines) {
    const scope = scopeOf(m);
    const mine = ops[scope] ?? [];
    out.push({ kind: "machine", key: m.key, scope, machineId: m.machineId, name: m.name, ...(m.via ? { via: m.via } : {}) });
    const spaceRow = (s: SpaceNode | PendingNode, group: string | null): SpaceRow => {
      const from = baseGroup.has(s.id) ? baseGroup.get(s.id)! : group;
      const touched = mine.some((o) => ("space" in o && o.space === s.id) || ("target" in o && o.of === "space" && o.target === s.id));
      const bits: string[] = [];
      if (from !== group) bits.push(`from ${from === null ? "Ungrouped" : baseGroupName.get(`${m.key}|${from}`) ?? "another group"}`);
      if (s.pinned) bits.push("pinned");
      if (s.minimized && !baseMin.get(s.id)) bits.push("hidden");
      if (!s.minimized && baseMin.get(s.id)) bits.push("shown");
      return {
        kind: "space", key: `s:${scope}:${s.id}`, scope, id: s.id, name: s.name, group, baseGroup: from, minimized: !!s.minimized,
        onComputer: !!baseMin.get(s.id), pinned: !!s.pinned, worktrees: countNested(s), changed: touched,
        ...(bits.length ? { note: bits.join(" · ") } : touched ? { note: "moved" } : {}),
      };
    };
    for (const c of m.children) {
      if (c.kind === "group") {
        const g = c as GroupNode;
        const touched = g.id !== null && mine.some((o) => ("group" in o && o.group === g.id) || ("id" in o && o.id === g.id) || ("target" in o && o.of === "group" && o.target === g.id));
        out.push({
          kind: "group", key: `g:${scope}:${g.id ?? "ungrouped"}`, scope, id: g.id, name: g.name, phone: !!g.phone, minimized: g.minimized,
          onComputer: g.id !== null && !!baseMin.get(`g:${g.id}`), changed: touched || !!g.phone, spaces: g.children.length,
        });
        for (const s of g.children) if (s.kind === "space" || s.kind === "pending") out.push(spaceRow(s, g.id));
      } else if (c.kind === "space" || c.kind === "pending") {
        out.push(spaceRow(c, null));
      }
    }
  }
  return out;
}

export interface Drop {
  scope: string;
  ops: Op[];
}

/**
 * What dropping the dragged row on `over` does. `lower`: the pointer is in the lower half of `over`.
 * A space dropped on a space goes before or after it, in its group; dropped on a group header it goes
 * first in that group. A group goes before or after the group of the row it is dropped on. Only within a
 * machine; null when nothing would change.
 */
export function dropOps(rows: readonly ArrangeRow[], dragKey: string, overKey: string, lower: boolean): Drop | null {
  const drag = rows.find((r) => r.key === dragKey);
  const over = rows.find((r) => r.key === overKey);
  if (!drag || !over || drag.kind === "machine" || drag === over) return null;
  const mine = rows.filter((r) => r.kind !== "machine" && r.scope === drag.scope);
  if (over.scope !== drag.scope || over.kind === "machine") return null;
  const ops: Op[] = [];

  if (drag.kind === "space") {
    const group = over.kind === "group" ? over.id : over.group;
    const siblings = (mine.filter((r) => r.kind === "space" && r.group === group && r !== drag) as SpaceRow[]);
    let idx = over.kind === "group" ? 0 : siblings.indexOf(over as SpaceRow) + (lower ? 1 : 0);
    if (idx < 0) idx = siblings.length;
    const pred = siblings[idx - 1]?.id ?? null;
    if (group !== drag.group) ops.push({ kind: "setGroup", space: drag.id, group });
    const same = (mine.filter((r) => r.kind === "space" && r.group === drag.group) as SpaceRow[]);
    const was = group === drag.group ? same[same.indexOf(drag) - 1]?.id ?? null : undefined;
    if (siblings.length && was !== pred) ops.push({ kind: "move", space: drag.id, after: pred });
  } else {
    if (drag.id === null) return null; // Ungrouped stays last
    const groups = mine.filter((r): r is GroupRow => r.kind === "group" && r.id !== null && r !== drag);
    const target = over.kind === "group" ? over.id : over.group;
    const at = target === null ? groups.length : groups.findIndex((g) => g.id === target);
    if (at < 0) return null; // dropped on its own spaces
    const idx = target === null || over.kind !== "group" || lower ? (target === null ? at : at + 1) : at;
    const pred = groups[idx - 1]?.id ?? null;
    const all = mine.filter((r): r is GroupRow => r.kind === "group" && r.id !== null);
    const was = all[all.indexOf(drag) - 1]?.id ?? null;
    if (was !== pred) ops.push({ kind: "moveGroup", group: drag.id, after: pred });
  }
  return ops.length ? { scope: drag.scope, ops } : null;
}
