/**
 * Applies the phone's changes on top of the computer's layout (design D7). Pure: the computer's order,
 * groups and minimized flags come in as `LayoutBase`, the stored ops are replayed in order, and the
 * result says what the phone shows, which ops took effect (`live`) and which name something the
 * computer no longer has (`dropped`).
 *
 * Only top-level spaces ("roots") move, change group or get pinned; their worktrees stay under
 * them, so a worktree moves with its root (`familyOf`). Any space can be minimized.
 */
import type { Op } from "./types";

export interface BaseGroup { id: string; name: string; minimized: boolean }

export interface BaseSpace {
  id: string;
  /** Top-level (not nested under another space). */
  root: boolean;
  /** A root's group, null: Ungrouped. */
  group: string | null;
  minimized: boolean;
}

/** The computer's layout of one machine: groups in drawn order, spaces in display order. */
export interface LayoutBase {
  groups: readonly BaseGroup[];
  spaces: readonly BaseSpace[];
}

export interface AppliedGroup extends BaseGroup {
  /** Made on this phone. */
  phone: boolean;
}

/** What the phone shows for one machine. */
export interface AppliedBase {
  groups: AppliedGroup[];
  /** All spaces in the phone's order (roots among themselves in their final order). */
  spaces: BaseSpace[];
  /** Spaces minimized now (the computer's or the phone's). */
  minimized: Set<string>;
  /** Spaces and groups hidden by a phone change only (the computer shows them). */
  phoneMinimized: Set<string>;
  /** Pinned roots, in the order they were pinned. */
  pinned: string[];
}

export interface ApplyResult {
  tree: AppliedBase;
  live: Op[];
  dropped: Op[];
}

/** Ops that read or write a computer-or-phone group. */
export const opNeedsGroups = (op: Op): boolean =>
  op.kind === "moveGroup" || op.kind === "newGroup" || op.kind === "renameGroup" || op.kind === "deleteGroup"
  || (op.kind === "setGroup" && op.group !== null) || ((op.kind === "minimize" || op.kind === "restore") && op.of === "group");

export function applyOverrides(base: LayoutBase, ops: readonly Op[]): ApplyResult {
  const groups: AppliedGroup[] = base.groups.map((g) => ({ ...g, phone: false }));
  const spaces: BaseSpace[] = base.spaces.map((s) => ({ ...s }));
  const minimized = new Set(base.spaces.filter((s) => s.minimized).map((s) => s.id));
  const minGroups = new Set(base.groups.filter((g) => g.minimized).map((g) => g.id));
  const baseMin = new Set([...minimized, ...minGroups]);
  const phoneMinimized = new Set<string>();
  const pinned: string[] = [];
  const live: Op[] = [];
  const dropped: Op[] = [];

  const space = (id: string) => spaces.find((s) => s.id === id);
  const root = (id: string) => { const s = space(id); return s && s.root ? s : undefined; };
  const group = (id: string) => groups.find((g) => g.id === id);
  /** Moves `item` in `list` to just after `after` (null: first). */
  const place = <T extends { id: string }>(list: T[], item: T, after: string | null) => {
    list.splice(list.indexOf(item), 1);
    list.splice(after === null ? 0 : list.findIndex((x) => x.id === after) + 1, 0, item);
  };

  // New phone groups first, so an op that names one works wherever it was stored.
  const order = [...ops.filter((o) => o.kind === "newGroup"), ...ops.filter((o) => o.kind !== "newGroup")];
  const ok = new Set<Op>();
  for (const op of order) {
    let applied = true;
    switch (op.kind) {
      case "newGroup": {
        if (group(op.id)) break; // already there
        const g: AppliedGroup = { id: op.id, name: op.name, minimized: false, phone: true };
        const at = op.after === null ? 0 : groups.findIndex((x) => x.id === op.after) + 1;
        // a neighbour the computer no longer has: the group goes last
        groups.splice(op.after !== null && at === 0 ? groups.length : at, 0, g);
        break;
      }
      case "move": {
        const s = root(op.space);
        const a = op.after === null ? null : root(op.after);
        if (!s || a === undefined || op.after === op.space) { applied = false; break; }
        place(spaces, s, op.after);
        break;
      }
      case "setGroup": {
        const s = root(op.space);
        if (!s || (op.group !== null && !group(op.group))) { applied = false; break; }
        s.group = op.group;
        break;
      }
      case "moveGroup": {
        const g = group(op.group);
        if (!g || (op.after !== null && (!group(op.after) || op.after === op.group))) { applied = false; break; }
        place(groups, g, op.after);
        break;
      }
      case "renameGroup": {
        const g = group(op.group);
        if (!g) { applied = false; break; }
        g.name = op.name;
        break;
      }
      case "deleteGroup": {
        const g = group(op.group);
        if (!g) { applied = false; break; }
        groups.splice(groups.indexOf(g), 1);
        for (const s of spaces) if (s.group === g.id) s.group = null;
        minGroups.delete(g.id);
        phoneMinimized.delete(g.id);
        break;
      }
      case "minimize":
      case "restore": {
        const exists = op.of === "group" ? !!group(op.target) : !!space(op.target);
        if (!exists) { applied = false; break; }
        const set = op.of === "group" ? minGroups : minimized;
        if (op.kind === "minimize") {
          set.add(op.target);
          if (baseMin.has(op.target)) phoneMinimized.delete(op.target); else phoneMinimized.add(op.target);
        } else {
          set.delete(op.target);
          phoneMinimized.delete(op.target);
        }
        break;
      }
      case "pin": {
        if (!root(op.space)) { applied = false; break; }
        if (!pinned.includes(op.space)) pinned.push(op.space);
        break;
      }
      case "unpin": {
        if (!root(op.space)) { applied = false; break; }
        const i = pinned.indexOf(op.space);
        if (i >= 0) pinned.splice(i, 1);
        break;
      }
    }
    if (applied) ok.add(op);
  }
  for (const op of ops) (ok.has(op) ? live : dropped).push(op);
  for (const g of groups) g.minimized = minGroups.has(g.id);
  return { tree: { groups, spaces, minimized, phoneMinimized, pinned }, live, dropped };
}
