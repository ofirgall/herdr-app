import type { Op } from "./types";

/** Names the Reset sheet needs; each returns undefined for an id it doesn't know (the id is shown then). */
export interface OpNames {
  space(id: string): string | undefined;
  group(id: string): string | undefined;
}

/** Names from plain maps (tests, simple callers). */
export const namesFrom = (spaces: Record<string, string>, groups: Record<string, string>): OpNames => ({
  space: (id) => spaces[id],
  group: (id) => groups[id],
});

/**
 * One change in words for the Reset sheet and its Undo ("dotfiles: back to Ungrouped",
 * "herdr-core: unpinned", "group later: removed"): the subject, a colon, what the phone does differently.
 */
export function describeOp(op: Op, names: OpNames): string {
  const space = (id: string) => names.space(id) || id;
  const group = (id: string) => names.group(id) || id;
  const subject = (target: string, of: "space" | "group") => (of === "group" ? `group ${group(target)}` : space(target));
  const after = (id: string | null, of: "space" | "group") =>
    id === null ? "moved to the top" : `moved after ${of === "group" ? `group ${group(id)}` : space(id)}`;
  switch (op.kind) {
    case "move": return `${space(op.space)}: ${after(op.after, "space")}`;
    case "moveGroup": return `group ${group(op.group)}: ${after(op.after, "group")}`;
    case "setGroup": return `${space(op.space)}: ${op.group === null ? "back to Ungrouped" : `in group ${group(op.group)}`}`;
    case "newGroup": return `group ${op.name || group(op.id)}: added on this phone`;
    case "renameGroup": return `group ${group(op.group)}: renamed to ${op.name}`;
    case "deleteGroup": return `group ${group(op.group)}: removed`;
    case "minimize": return `${subject(op.target, op.of)}: minimized`;
    case "restore": return `${subject(op.target, op.of)}: restored`;
    case "pin": return `${space(op.space)}: pinned`;
    case "unpin": return `${space(op.space)}: unpinned`;
  }
}
