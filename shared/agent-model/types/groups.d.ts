/** The document key of an entries map: `spaces` (herdr.space-meta) or `chats` (herdr.conversations). */
export declare const SPACES = "spaces";
export declare const CHATS = "chats";
/** The entries map under `key` (an empty object when missing or not an object). */
export declare const entriesOf: (meta: any, key?: string) => any;
/**
 * The doc's groups in drawn order, as { id, name, machine (null: this computer), minimized };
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
/** What `doc.update` writes: entries `ids` in group `groupId` (null: no group); entries left empty are dropped. */
export declare function withGroup(value: any, ids: any, groupId: any, key?: string): any;
/** A family into a group: its root (family[0]) stores `groupId`, the nested spaces lose any of their own (D1). */
export declare function withFamilyGroup(value: any, family: any, groupId: any, key?: string): any;
/**
 * Appends a group { id, name } (the value unchanged for an empty name or a known id). The
 * spaces document also stores its `machine`; the conversations document is per machine and does not.
 */
export declare function withNewGroup(value: any, { id, name, machine }: {
    id: any;
    machine?: any;
    name: any;
}, key?: string): any;
/** Renames group `id` (the value unchanged for an empty name or an unknown id). */
export declare function withRenamedGroup(value: any, id: any, name: any): any;
/** Deletes group `id` and clears it from every entry, which falls back to no group. */
export declare function withoutGroup(value: any, id: any, key?: string): any;
/** Group `id` minimized (on) or restored; the flag is dropped when restored. */
export declare function withGroupMinimized(value: any, id: any, on: any): any;
/**
 * The groups in a new drawn order. `order` lists group ids (or `{ id, name }` for a group the doc
 * does not hold yet, such as an automatic one being placed); listed groups come first in that
 * order, the doc's other groups follow in their old order. Unknown plain ids are skipped. Stored
 * fields (`minimized`, ...) are kept.
 */
export declare function withGroupOrder(value: any, order: any): any;
