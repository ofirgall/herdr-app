import type { KeyValueStorage } from "../core/machines";
import { OVERRIDES_KEY, isOp, isPhoneGroup, opKey, opsEqual, type Op, type ScopeData } from "./types";

const EMPTY_OPS: readonly Op[] = Object.freeze([]);
const EMPTY_SET: Readonly<Record<string, true>> = Object.freeze({});

/** The stored machine a scope (`targetKey`) belongs to. */
const ownerOf = (scope: string): string => { const at = scope.indexOf(">"); return at < 0 ? scope : scope.slice(0, at); };

const trueMap = (v: unknown): Record<string, true> => {
  const out: Record<string, true> = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (x === true) out[k] = true;
  return out;
};

/**
 * The phone's changes to the layout, per scope, kept in `localStorage` (design D7). Reads are
 * synchronous so the tree paints in its phone order the first time. The array returned by `ops()`
 * keeps its identity until that scope changes, so it works as a memo key.
 */
export class PhoneLayoutStore {
  private data: Record<string, ScopeData> = {};
  private listeners = new Set<() => void>();

  constructor(private storage: KeyValueStorage | null = (globalThis as any).localStorage ?? null, private key = OVERRIDES_KEY) {
    try {
      const raw = this.storage?.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [scope, v] of Object.entries<any>(parsed)) {
          if (!v || typeof v !== "object") continue;
          const ops = (Array.isArray(v.ops) ? v.ops : []).filter(isOp);
          const data: ScopeData = { ops, folds: trueMap(v.folds), opened: trueMap(v.opened) };
          if (!this.isEmpty(data)) this.data[scope] = data;
        }
      }
    } catch { /* unreadable: start empty */ }
  }

  private isEmpty(d: ScopeData): boolean {
    return !d.ops.length && !Object.keys(d.folds).length && !Object.keys(d.opened).length;
  }

  /** Scopes that hold anything. */
  scopes(): string[] { return Object.keys(this.data); }

  /** The scope's changes in order. The same array until the scope's changes change. */
  ops(scope: string): readonly Op[] { return this.data[scope]?.ops ?? EMPTY_OPS; }

  /** Number of changes in a scope (folding is not a change). */
  count(scope: string): number { return this.ops(scope).length; }

  /** Number of changes over all scopes, or over the scopes of one stored machine. */
  total(machineId?: string): number {
    let n = 0;
    for (const [scope, d] of Object.entries(this.data)) if (!machineId || ownerOf(scope) === machineId) n += d.ops.length;
    return n;
  }

  /**
   * Adds a change. One change per (kind, target) is kept: a later one replaces the earlier and goes last
   * (minimize/restore and pin/unpin replace each other, except that a restore of a phone minimize removes both). Deleting a group made on the phone removes
   * the group and what refers to it instead of storing a delete; spaces put in it go to Ungrouped.
   */
  add(scope: string, op: Op): void {
    const cur = [...this.ops(scope)];
    let next: Op[];
    if (op.kind === "deleteGroup" && isPhoneGroup(op.group)) {
      next = cur
        .filter((o) => !((o.kind === "newGroup" && o.id === op.group) || (o.kind === "renameGroup" && o.group === op.group)
          || (o.kind === "moveGroup" && o.group === op.group) || (o.kind === "minimize" && o.of === "group" && o.target === op.group)
          || (o.kind === "restore" && o.of === "group" && o.target === op.group)))
        // a group placed after the deleted one is placed at its start instead
        .map((o) => (o.kind === "moveGroup" || o.kind === "newGroup") && o.after === op.group ? { ...o, after: null } : o)
        .map((o) => (o.kind === "setGroup" && o.group === op.group ? { ...o, group: null } : o));
    } else if (op.kind === "restore" && cur.some((o) => o.kind === "minimize" && o.of === op.of && o.target === op.target)) {
      // Restoring what only the phone minimized undoes that change: nothing is left to reset.
      next = cur.filter((o) => !(o.kind === "minimize" && o.of === op.of && o.target === op.target));
    } else {
      const k = opKey(op);
      next = [...cur.filter((o) => opKey(o) !== k), op];
    }
    this.setOps(scope, next);
  }

  /** Removes the change at `index` (the Reset sheet's Undo). */
  remove(scope: string, index: number): void {
    const cur = this.ops(scope);
    if (index < 0 || index >= cur.length) return;
    this.setOps(scope, cur.filter((_, i) => i !== index));
  }

  /** Removes changes that are no longer applicable (pruning). Matches by content. */
  drop(scope: string, dropped: readonly Op[]): void {
    if (!dropped.length) return;
    const cur = this.ops(scope);
    const next = cur.filter((o) => !dropped.some((d) => opsEqual(o, d)));
    if (next.length !== cur.length) this.setOps(scope, next);
  }

  /** Drops every change of the scope; folds and opened marks stay. */
  reset(scope: string): void { this.setOps(scope, []); }

  /** Drops every change of every scope of a stored machine (or of all machines). */
  resetAll(machineId?: string): void {
    for (const scope of this.scopes()) if (!machineId || ownerOf(scope) === machineId) this.setOps(scope, [], true);
    this.save();
  }

  // ---- folds: kept on the phone, not changes

  folds(scope: string): Readonly<Record<string, true>> { return this.data[scope]?.folds ?? EMPTY_SET; }
  isFolded(scope: string, id: string): boolean { return !!this.data[scope]?.folds[id]; }
  setFolded(scope: string, id: string, folded: boolean): void {
    if (this.isFolded(scope, id) === folded) return;
    this.edit(scope, (d) => {
      const folds = { ...d.folds };
      if (folded) folds[id] = true; else delete folds[id];
      return { ...d, folds };
    });
  }

  // ---- opened: phone-made spaces stop being marked "new" once opened here

  opened(scope: string): Readonly<Record<string, true>> { return this.data[scope]?.opened ?? EMPTY_SET; }
  markOpened(scope: string, id: string): void {
    if (this.data[scope]?.opened[id]) return;
    this.edit(scope, (d) => ({ ...d, opened: { ...d.opened, [id]: true } }));
  }

  // ---- forgetting machines

  /** Forgetting a machine deletes its scopes (`MachineStore.remove`). */
  forget(machineId: string): void {
    const gone = this.scopes().filter((s) => ownerOf(s) === machineId);
    if (!gone.length) return;
    for (const s of gone) delete this.data[s];
    this.save();
  }

  /** Keeps only the scopes of these stored machines (`MachineStore.replace`). */
  retain(machineIds: Iterable<string>): void {
    const keep = new Set(machineIds);
    const gone = this.scopes().filter((s) => !keep.has(ownerOf(s)));
    if (!gone.length) return;
    for (const s of gone) delete this.data[s];
    this.save();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ---- internals

  private setOps(scope: string, ops: Op[], quiet = false): void {
    const cur = this.ops(scope);
    if (ops.length === cur.length && ops.every((o, i) => o === cur[i] || opsEqual(o, cur[i]!))) return;
    this.edit(scope, (d) => ({ ...d, ops }), quiet);
  }

  private edit(scope: string, fn: (d: ScopeData) => ScopeData, quiet = false): void {
    const d = fn(this.data[scope] ?? { ops: [], folds: {}, opened: {} });
    if (this.isEmpty(d)) delete this.data[scope]; else this.data[scope] = d;
    if (!quiet) this.save();
  }

  private save(): void {
    try {
      if (Object.keys(this.data).length) this.storage?.setItem(this.key, JSON.stringify(this.data));
      else this.storage?.removeItem(this.key);
    } catch { /* full or private mode: keep in memory */ }
    for (const cb of [...this.listeners]) cb();
  }
}
