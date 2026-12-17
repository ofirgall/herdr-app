/** The `herdr.space-meta` entries: space id -> { parent?, folder?, ... }. */
export declare function metaSpaces(meta: any): any;
/**
 * Space id -> the space it hangs under, from the meta doc; false for a space dragged out of its
 * nesting (`root: true`), which stays at the top even when it is a linked worktree of a repo.
 */
export declare function parentsOf(meta: any): {};
/** Space id -> the worktree folder it stands for, from the meta doc. */
export declare function foldersOf(meta: any): {};
/** What `doc.update` writes: the meta value with `id` hanging under `parent` for `folder`. */
export declare function withWorktreeSpace(value: any, id: any, parent: any, folder: any): any;
/**
 * What `doc.update` writes when space `id` is dragged into or out of a nesting: `parent` a space
 * id (it hangs under that space), or false (it stays at the top, even as a linked worktree).
 */
export declare function withNesting(value: any, id: any, parent: any): any;
/** Links of one space from the space-meta value: token -> web URL. */
export declare function spaceLinks(meta: any, spaceId: any): {};
/** Space ids left out of the jump numbers (`skip`). */
export declare const skipSet: (meta: any) => Set<string>;
/** Space ids folded into their list's "+N more" (`minimized`). */
export declare const minimizedSet: (meta: any) => Set<string>;
/**
 * What `doc.update` writes: per-space flag `flag` (skip, minimized) of space `id` on or off; `on`
 * undefined flips it. An entry left empty is dropped; other fields are kept.
 */
export declare function withSpaceFlag(value: any, id: any, flag: any, on: any): any;
/**
 * The meta doc's groups in drawn order, as { id, name, machine (null: this computer), minimized };
 * malformed entries and repeated ids are dropped. With `machine` given (null: this computer),
 * only that machine's.
 */
export declare function groupsOf(meta: any, machine: any): any[];
/** The top of `spaceId`'s nesting chain in `tree` (the flat nodes { id, parent }): itself when not nested. */
export declare function rootOf(tree: any, spaceId: any): any;
/** The ids of `spaceId`'s whole family: its root and every space nested under it, root first. */
export declare function familyOf(tree: any, spaceId: any): any[];
/** A fresh group id: "g-" and a few base36 characters. */
export declare const newGroupId: (rand?: () => number) => string;
/**
 * The id of the group a space is in, resolved through its root: `tree` is the flat nodes ({ id, parent })
 * and a nested space reads the group of the top of its chain, whatever its own entry says. An
 * id the doc has no group for (deleted in another window) is null: Ungrouped.
 */
export declare function groupOf(meta: any, tree: any, spaceId: any): string;
/** What `doc.update` writes: `spaceIds` (a family's root and worktrees) in group `groupId`, null: Ungrouped. */
export declare function withGroup(value: any, spaceIds: any, groupId: any): any;
/** A family into a group: its root (family[0]) stores `groupId`, the nested spaces lose any of their own (D1). */
export declare function withFamilyGroup(value: any, family: any, groupId: any): any;
/** Appends a group { id, name, machine } (the value unchanged for an empty name or a known id). */
export declare function withNewGroup(value: any, { id, name, machine }: {
    id: any;
    machine?: any;
    name: any;
}): any;
/** Renames group `id` (the value unchanged for an empty name or an unknown id). */
export declare function withRenamedGroup(value: any, id: any, name: any): any;
/** Deletes group `id` and clears it from every space, which falls back to Ungrouped. */
export declare function withoutGroup(value: any, id: any): any;
/** Group `id` minimized (on) or restored; the flag is dropped when restored. */
export declare function withGroupMinimized(value: any, id: any, on: any): any;
/**
 * orderByGroups(rows, meta, { idOf, machineOf, depthOf }) -> rows
 *
 * rows: nestSpaces' output, top-level families (a depth 0 row and the deeper rows after it).
 * A stable sort of the families by machine (in order of first appearance), then the group's
 * place in the doc, Ungrouped last; a family stays together, in its order, and families of one
 * group keep their relative order. Without groups, the rows as they were.
 */
export declare function orderByGroups(rows: any, meta: any, { idOf, machineOf, depthOf }?: {
    depthOf?: (r: any) => any;
    idOf?: (r: any) => any;
    machineOf?: (r: any) => any;
}): any;
/**
 * withGroupHeaders(tree, meta, { collapsed, peeked }) -> nodes
 *
 * tree: the flat space nodes (depth, parent, machine, agents). In each machine that has groups, a
 * header node precedes each group's spaces (groups in the doc's order, empty ones too), then an
 * Ungrouped header and its spaces:
 *   { id: "group:<gid>", depth: 0, machine, group: { id, name, collapsed, peeked, minimized, counts, ungrouped? } }
 * (Ungrouped: id "group:ungrouped:<machine>", group.id null, ungrouped: true, never collapsed.)
 * counts: [{ status, count }] of the agents in the group's spaces, most urgent first.
 * collapsed: ids of the collapsed groups; their spaces are dropped, unless peeked (the one id a
 * jump opened): then they stay and group.peeked is true. A machine with no groups is untouched:
 * with none anywhere the tree itself comes back.
 */
export declare function withGroupHeaders(tree: any, meta: any, { collapsed, peeked }?: {
    collapsed?: Set<any>;
    peeked?: any;
}): any;
