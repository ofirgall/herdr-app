import { newGroupId } from "./groups.js";
export { newGroupId };
/** The schema version this module reads and writes. */
export declare const V = 1;
/** Archive-only entries older than this many days are pruned. */
export declare const ARCHIVE_DAYS = 90;
/** The key of a conversation: `<agent>:<session id>`. */
export declare const chatKey: (agent: any, id: any) => string;
/** `{ agent, id }` of a chat key, or null for anything else (a terminal-keyed row has no key in the document). */
export declare function parseChatKey(key: any): {
    agent: string;
    id: string;
};
/** The id of an automatic group: `repo:<key>`. */
export declare const autoGroupId: (repoKey: any) => string;
/** Whether a group id is automatic (an id of the document's `groups` that stands for a repo). */
export declare const isAutoGroup: (id: any) => boolean;
/**
 * Per-chat organisation read from the document: key -> { group, parent, root, pinned, archived,
 * title, order }, every field null/false when absent; malformed entries and fields are dropped.
 * @returns {Map<string, { group: string | null, parent: string | null, root: boolean, pinned: number | null, archived: number | null, title: string | null, order: number | null }>}
 */
export declare function chatsOf(doc: any): Map<string, {
    group: string | null;
    parent: string | null;
    root: boolean;
    pinned: number | null;
    archived: number | null;
    title: string | null;
    order: number | null;
}>;
/** The document's groups in drawn order: { id, name, minimized, auto }. */
export declare const chatGroupsOf: (doc: any) => {
    id: any;
    name: any;
    minimized: any;
    auto: boolean;
}[];
/** When the one-time pins migration ran (ms), or null. */
export declare const pinsMigratedAt: (doc: any) => number;
/** Whether a client may write: the document's `v` is not newer than this module's. */
export declare const writable: (value: any) => boolean;
/** Pins chat `key` at `at` (ms): pinned chats are listed in pin order. A chat already pinned keeps its time. */
export declare const withPin: (value: any, key: any, at: any) => any;
/** Unpins chat `key`. */
export declare const withUnpin: (value: any, key: any) => any;
/** Archives chat `key` at `at` (ms). */
export declare const withArchived: (value: any, key: any, at: any) => any;
/** Clears the archive mark of chat `key` (resuming does this). */
export declare const withUnarchived: (value: any, key: any) => any;
/** Renames chat `key`; an empty title goes back to the session's own. */
export declare const withTitle: (value: any, key: any, title: any) => any;
/**
 * Nests chat `key` under chat `parent` (a key); `false` detaches it (`root: true`: it stays at the
 * top even when it is a fork); `null` clears both and the fork lineage applies again. Nesting
 * under itself is ignored. Moving a chat gives it no order of its own.
 */
export declare const withParent: (value: any, key: any, parent: any) => any;
/** `root` on or off for chat `key` (see `withParent`). */
export declare const withRoot: (value: any, key: any, on: any) => any;
/**
 * Puts chat `key` in group `groupId` (null: back to its automatic group). Only roots store their
 * group, so pass `{ detach: true }` for a chat that is nested (a fork or a manual child) to also
 * make it a root of the group. `name` is the display name for an automatic target group
 * (`repo:<key>`), which the document holds only once something is set on it. The chat's manual
 * order belongs to its old group and is cleared.
 */
/** @param {any} value @param {string} key @param {string | null} groupId @param {{ detach?: boolean, name?: string }} [opts] */
export declare function withMoveToGroup(value: any, key: string, groupId: string | null, { detach, name }?: {
    detach?: boolean;
    name?: string;
}): any;
/**
 * Sets the manual order of `keys` (the chats of one level of one group, top to bottom): each gets
 * order 1, 2, 3 ... in that sequence. Chats the list leaves out keep theirs.
 */
export declare function withOrder(value: any, keys: any): any;
/** A new user group (`id` from `newGroupId()`, made once outside the update function); unchanged for an empty name or known id. */
export declare const withNewChatGroup: (value: any, { id, name }: {
    id: any;
    name: any;
}) => any;
/** Renames a group in the document (user or automatic). To rename an automatic group that is not there yet, see `withRenamedAutoGroup`. */
export declare const withRenamedChatGroup: (value: any, id: any, name: any) => any;
/** Deletes a group; its chats fall back to their automatic groups. */
export declare const withoutChatGroup: (value: any, id: any) => any;
/**
 * Folds or restores group `id`. An automatic group (`repo:…`) the document does not hold yet is
 * added (with `name`, its repo's name) so the flag has a place to live.
 */
/** @param {any} value @param {string} id @param {boolean} on @param {{ name?: string }} [opts] */
export declare function withChatGroupMinimized(value: any, id: string, on: boolean, { name }?: {
    name?: string;
}): any;
/**
 * The groups of a card list in a new order: ids, or `{ id, name }` for automatic groups the
 * document does not hold yet (being placed by hand). See `withGroupOrder`.
 */
export declare const withChatGroupOrder: (value: any, order: any) => any;
/**
 * Renaming an automatic group makes it yours: a user group `{ id: newId, name }` is created,
 * in the place the automatic group had in the list (else at the end), and `memberKeys` (the
 * conversations the automatic group shows as roots right now: `build()`'s card rows with
 * `depth` 0) are put in it. The automatic group's own entry is removed, so new conversations
 * of that repo get a fresh automatic group. `newId` is made once, outside the update function.
 */
export declare function withRenamedAutoGroup(value: any, autoId: any, newId: any, name: any, memberKeys: any): any;
/**
 * Pins to migrate from running terminals: `{ key: pinnedAt }` for each terminal that has a
 * non-empty `herdr.pinned` label and a `session`. The label holds no time, so every pin gets `now`
 * (ties show in key order). Terminals: `{ labels, session: { agent, id } }`.
 */
export declare function pinsFromTerminals(terminals: any, now: any): {};
/**
 * The one-time pins migration, for a create-only or compare-and-set write: adds `pins` (from
 * `pinsFromTerminals`) that the document does not already pin and sets `migrated.pins` to `now`.
 * Unchanged when already migrated (`pinsMigratedAt`).
 */
export declare function withPinsMigrated(value: any, pins: any, now: any): any;
/**
 * Prunes archive-only entries (the chat has only `archived`): those older than 90 days go, and
 * while the document is over `max` bytes the oldest of the rest go. Entries with `group`, `parent`,
 * `root`, `pinned`, `title` or `order` are never dropped. Returns the value itself when nothing
 * went, else a copy.
 */
/** @param {any} value @param {{ now?: number, max?: number }} [opts] */
export declare function fit(value: any, { now, max }?: {
    now?: number;
    max?: number;
}): any;
/**
 * The function for `doc.update`: applies `write` (one of the `with*` writers, already bound to
 * its arguments: `(v) => withPin(v, key, now)`) and then prunes (`fit`). Use it so the document
 * stays bounded on every write. A writer that changed nothing (a newer `v`, an unknown id, an empty
 * name) gives `undefined`, which `doc.update` takes as "leave the document alone".
 * @param {(value: any) => any} write
 * @param {number} now
 */
export declare const updater: (write: (value: any) => any, now: number) => (value: any) => any;
