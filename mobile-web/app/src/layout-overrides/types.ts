/**
 * The phone's own changes to the Spaces tree (design D7). They are kept on the device and applied on
 * top of the computer's layout; nothing here is ever written to the computer.
 *
 * Ids are layout space ids and space-meta group ids. A group made on the phone has an id of the
 * form `p:<uuid>` (`newPhoneGroupId`). `after: null` means "first".
 */

export type Op =
  /** Put a space (with its worktrees) after another space of its machine. */
  | { kind: "move"; space: string; after: string | null }
  /** Put a group after another group of its machine. */
  | { kind: "moveGroup"; group: string; after: string | null }
  /** Put a space in a group, or in Ungrouped (`group: null`). */
  | { kind: "setGroup"; space: string; group: string | null }
  /** A group that exists on this phone only. */
  | { kind: "newGroup"; id: string; name: string; after: string | null }
  /** A computer group or a phone group, as the phone shows it. */
  | { kind: "renameGroup"; group: string; name: string }
  /** The group disappears on the phone; its spaces show under Ungrouped. */
  | { kind: "deleteGroup"; group: string }
  /** Folds a space or a group into "+N more" on the phone. `of` says what `target` is. */
  | { kind: "minimize"; target: string; of: "space" | "group" }
  /** Shows a space or group the computer has minimized. */
  | { kind: "restore"; target: string; of: "space" | "group" }
  | { kind: "pin"; space: string }
  | { kind: "unpin"; space: string };

export type OpKind = Op["kind"];

/** What is stored for one scope (`targetKey(machineId, on)`). */
export interface ScopeData {
  ops: Op[];
  /** Folded groups/spaces on the phone. Folding is not a change: it never counts and never shows the pill. */
  folds: Record<string, true>;
  /** Spaces opened on this phone (so a phone-made "new" space stops being marked). Never written to the computer. */
  opened: Record<string, true>;
}

export const OVERRIDES_KEY = "herdr.phone-layout.v1";

export const PHONE_GROUP_PREFIX = "p:";
export const isPhoneGroup = (id: string): boolean => id.startsWith(PHONE_GROUP_PREFIX);
export const newPhoneGroupId = (): string => `${PHONE_GROUP_PREFIX}${globalThis.crypto.randomUUID()}`;

const isStr = (v: unknown): v is string => typeof v === "string" && v !== "";
const isIdOrNull = (v: unknown): v is string | null => v === null || isStr(v);
const isOf = (v: unknown): v is "space" | "group" => v === "space" || v === "group";

/** A stored op that is well formed; anything else (a newer or damaged entry) is dropped on load. */
export function isOp(v: unknown): v is Op {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  switch (o.kind) {
    case "move": return isStr(o.space) && isIdOrNull(o.after);
    case "moveGroup": return isStr(o.group) && isIdOrNull(o.after);
    case "setGroup": return isStr(o.space) && isIdOrNull(o.group);
    case "newGroup": return isStr(o.id) && typeof o.name === "string" && isIdOrNull(o.after);
    case "renameGroup": return isStr(o.group) && typeof o.name === "string";
    case "deleteGroup": return isStr(o.group);
    case "minimize":
    case "restore": return isStr(o.target) && isOf(o.of);
    case "pin":
    case "unpin": return isStr(o.space);
    default: return false;
  }
}

/**
 * What an op is about, for compaction (one op per key): a later op with the same key replaces the
 * earlier one. minimize/restore share a key (the last one wins), as do pin/unpin.
 */
export function opKey(op: Op): string {
  switch (op.kind) {
    case "move": return `move:${op.space}`;
    case "moveGroup": return `moveGroup:${op.group}`;
    case "setGroup": return `setGroup:${op.space}`;
    case "newGroup": return `newGroup:${op.id}`;
    case "renameGroup": return `renameGroup:${op.group}`;
    case "deleteGroup": return `deleteGroup:${op.group}`;
    case "minimize":
    case "restore": return `visibility:${op.of}:${op.target}`;
    case "pin":
    case "unpin": return `pin:${op.space}`;
  }
}

/** Every id an op names (its target and the neighbour it is placed after). */
export function opTargets(op: Op): string[] {
  switch (op.kind) {
    case "move": return op.after ? [op.space, op.after] : [op.space];
    case "moveGroup": return op.after ? [op.group, op.after] : [op.group];
    case "setGroup": return op.group ? [op.space, op.group] : [op.space];
    case "newGroup": return op.after ? [op.id, op.after] : [op.id];
    case "renameGroup":
    case "deleteGroup": return [op.group];
    case "minimize":
    case "restore": return [op.target];
    case "pin":
    case "unpin": return [op.space];
  }
}

export const opsEqual = (a: Op, b: Op): boolean => JSON.stringify(a) === JSON.stringify(b);
