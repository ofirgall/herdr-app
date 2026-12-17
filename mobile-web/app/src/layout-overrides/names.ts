import { groupsOf } from "@herdr/agent-model/space-meta.js";
import type { Layout } from "../core/layout";
import type { OpNames } from "./describe";
import type { Op } from "./types";

/** Names for `describeOp`: spaces from the layout, groups from space-meta and the changes themselves (phone groups, renames). */
export function namesOf(layout: Layout, meta: unknown, ops: readonly Op[]): OpNames {
  const spaces = new Map(layout.spaces.map((s) => [s.id, s.name] as const));
  const groups = new Map((groupsOf(meta, undefined) as { id: string; name: string }[]).map((g) => [g.id, g.name] as const));
  for (const o of ops) {
    if (o.kind === "newGroup") groups.set(o.id, o.name);
  }
  for (const o of ops) if (o.kind === "renameGroup") groups.set(o.group, o.name);
  return { space: (id) => spaces.get(id) || undefined, group: (id) => groups.get(id) || undefined };
}
