import { useEffect, useRef } from "preact/hooks";
import type { PhoneLayoutStore } from "../layout-overrides/store";
import type { GitSource, HostTree, SessionLike } from "../model/tree-inputs";
import { buildTree } from "../model/tree";
import type { BuildOptions, Folds, Overrides, Tree } from "../model/tree-types";
import { treeHost } from "./git";
import { useSubscription } from "./hooks";

/** What a `MachineSession` offers: its config and a state object that is replaced on every change. */
export interface SessionSource {
  config: { id: string; name: string };
  state: Omit<SessionLike, "id" | "name" | "openedOnPhone">;
}

export interface TreeOptions extends BuildOptions {
  git?: GitSource;
  /** Host facts the tree draws; default: what the host wiring last set (`treeHost`). */
  host?: HostTree;
  overrides?: Overrides;
  folds?: Folds;
  /** Space ids opened on this phone, by session (machine) id. */
  openedOnPhone?: ReadonlyMap<string, ReadonlySet<string>>;
}

const NO_FOLDS: Folds = {};
const NO_OVERRIDES: Overrides = {};

/**
 * A memoizing `buildTree`: the same Tree comes back while every input keeps its identity (each
 * session's `state` object, git, overrides, folds, root, opened set). A change to one session's state
 * rebuilds the tree, other sessions' `SessionLike` objects are reused.
 */
export function createTreeMemo() {
  const likes = new WeakMap<object, { opened: ReadonlySet<string> | undefined; like: SessionLike }>();
  let lastKey: unknown[] | undefined;
  let last: Tree | undefined;

  const like = (s: SessionSource, opened: ReadonlySet<string> | undefined): SessionLike => {
    const hit = likes.get(s.state);
    if (hit && hit.opened === opened && hit.like.id === s.config.id && hit.like.name === s.config.name) return hit.like;
    const next: SessionLike = { ...s.state, id: s.config.id, name: s.config.name, ...(opened ? { openedOnPhone: opened } : {}) };
    likes.set(s.state, { opened, like: next });
    return next;
  };

  return (sessions: readonly SessionSource[], opts: TreeOptions = {}): Tree => {
    const likeList = sessions.map((s) => like(s, opts.openedOnPhone?.get(s.config.id)));
    const key: unknown[] = [...likeList, opts.git, opts.host, opts.overrides, opts.folds, opts.root, opts.flat];
    if (last && lastKey && key.length === lastKey.length && key.every((k, i) => k === lastKey![i])) return last;
    lastKey = key;
    last = buildTree({ sessions: likeList, git: opts.git, host: opts.host }, opts.overrides ?? NO_OVERRIDES, opts.folds ?? NO_FOLDS, { root: opts.root, flat: opts.flat });
    return last;
  };
}

/** The stored machine a scope (`targetKey`) belongs to. */
const ownerOf = (scope: string): string => { const at = scope.indexOf(">"); return at < 0 ? scope : scope.slice(0, at); };

export interface LayoutSnapshot {
  overrides: Overrides;
  folds: Folds;
  openedOnPhone: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * The store's changes, folds and opened marks as `buildTree` takes them. The same snapshot comes back
 * (so the tree memo holds) until a scope's changes, folds or opened marks change.
 */
export function createSnapshotter(store: PhoneLayoutStore) {
  let last: (LayoutSnapshot & { refs: unknown[] }) | undefined;
  const openedSets = new Map<string, { refs: unknown[]; set: Set<string> }>();
  return (): LayoutSnapshot => {
    const scopes = store.scopes().sort();
    const refs: unknown[] = [];
    for (const s of scopes) refs.push(s, store.ops(s), store.folds(s), store.opened(s));
    if (last && last.refs.length === refs.length && last.refs.every((r, i) => r === refs[i])) return last;
    const overrides: Record<string, readonly import("../layout-overrides/types").Op[]> = {};
    const folds: Record<string, true> = {};
    const byOwner = new Map<string, string[]>();
    for (const s of scopes) {
      if (store.ops(s).length) overrides[s] = store.ops(s);
      Object.assign(folds, store.folds(s));
      const list = byOwner.get(ownerOf(s)) ?? [];
      list.push(s);
      byOwner.set(ownerOf(s), list);
    }
    const opened = new Map<string, ReadonlySet<string>>();
    for (const [owner, list] of byOwner) {
      const ids = list.flatMap((s) => Object.keys(store.opened(s)));
      if (!ids.length) continue;
      const lr = list.map((s) => store.opened(s));
      const prev = openedSets.get(owner);
      // the same Set while the marks are the same, so a session's SessionLike is reused
      if (prev && prev.refs.length === lr.length && prev.refs.every((r, i) => r === lr[i])) { opened.set(owner, prev.set); continue; }
      const set = new Set(ids);
      openedSets.set(owner, { refs: lr, set });
      opened.set(owner, set);
    }
    last = { overrides, folds, openedOnPhone: opened, refs };
    return last;
  };
}

/**
 * The Spaces tree for these sessions, rebuilt only when an input's identity changes. With `layout` (the
 * phone's changes; `services.store.layout`) the tree has them applied, folds and opened marks come from
 * it, the screen redraws when it changes, and changes whose target the computer no longer has are
 * removed from it (only while that machine is connected and its documents were read).
 */
export function useTree(sessions: readonly SessionSource[], opts: TreeOptions & { layout?: PhoneLayoutStore } = {}): Tree {
  const memo = useRef<ReturnType<typeof createTreeMemo> | undefined>(undefined);
  memo.current ??= createTreeMemo();
  const snap = useRef<{ store: PhoneLayoutStore; take: () => LayoutSnapshot } | undefined>(undefined);
  useSubscription(opts.layout);
  let merged: TreeOptions = opts.host ? opts : { ...opts, host: treeHost.value };
  if (opts.layout) {
    if (snap.current?.store !== opts.layout) snap.current = { store: opts.layout, take: createSnapshotter(opts.layout) };
    const s = snap.current.take();
    merged = { ...merged, overrides: opts.overrides ?? s.overrides, folds: opts.folds ?? s.folds, openedOnPhone: opts.openedOnPhone ?? s.openedOnPhone };
  }
  const tree = memo.current(sessions, merged);
  const layout = opts.layout;
  useEffect(() => {
    if (!layout) return;
    for (const d of tree.dropped) if (d.prunable.length) layout.drop(d.scope, d.prunable);
  }, [tree, layout]);
  return tree;
}
