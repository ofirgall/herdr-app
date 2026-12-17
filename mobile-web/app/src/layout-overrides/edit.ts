/**
 * Edits to the phone's changes that keep the list tidy: a change that would only repeat what the
 * computer has is not stored (and a stored one it undoes is removed), so the pill and the Reset list
 * count real differences only. Used by the Arrange screen.
 */
import type { PhoneLayoutStore } from "./store";
import { opKey, type Op } from "./types";

/** Removes the stored change with this one's kind and target (minimize and restore, pin and unpin share one). */
export function removeLike(store: PhoneLayoutStore, scope: string, op: Op): void {
  const k = opKey(op);
  const i = store.ops(scope).findIndex((o) => opKey(o) === k);
  if (i >= 0) store.remove(scope, i);
}

/** Pins or unpins a space on this phone (the computer has no pins: unpinning removes the change). */
export function setPinned(store: PhoneLayoutStore, scope: string, space: string, on: boolean): void {
  if (on) store.add(scope, { kind: "pin", space });
  else removeLike(store, scope, { kind: "pin", space });
}

/** Minimizes or restores a space or group on this phone; `onComputer` is what the computer shows now. */
export function setMinimized(store: PhoneLayoutStore, scope: string, target: string, of: "space" | "group", on: boolean, onComputer: boolean): void {
  if (on === onComputer) removeLike(store, scope, { kind: "minimize", target, of });
  else store.add(scope, { kind: on ? "minimize" : "restore", target, of });
}

/** Puts a space in a group (null: Ungrouped); `onComputer` is the group the computer has it in. */
export function setSpaceGroup(store: PhoneLayoutStore, scope: string, space: string, group: string | null, onComputer: string | null): void {
  if (group === onComputer) removeLike(store, scope, { kind: "setGroup", space, group });
  else store.add(scope, { kind: "setGroup", space, group });
}

/** Renames a group as the phone shows it. A phone group just gets its new name. */
export function renameGroup(store: PhoneLayoutStore, scope: string, group: string, name: string, onComputer?: string): void {
  const made = store.ops(scope).find((o) => o.kind === "newGroup" && o.id === group);
  if (made && made.kind === "newGroup") store.add(scope, { ...made, name });
  else if (name === onComputer) removeLike(store, scope, { kind: "renameGroup", group, name });
  else store.add(scope, { kind: "renameGroup", group, name });
}
