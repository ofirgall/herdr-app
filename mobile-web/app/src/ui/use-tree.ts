import { useRef } from "preact/hooks";
import type { GitSource, SessionLike } from "../model/tree-inputs";
import { buildTree } from "../model/tree";
import type { BuildOptions, Folds, Overrides, Tree } from "../model/tree-types";

/** What a `MachineSession` offers: its config and a state object that is replaced on every change. */
export interface SessionSource {
  config: { id: string; name: string };
  state: Omit<SessionLike, "id" | "name" | "openedOnPhone">;
}

export interface TreeOptions extends BuildOptions {
  git?: GitSource;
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
    const key: unknown[] = [...likeList, opts.git, opts.overrides, opts.folds, opts.root];
    if (last && lastKey && key.length === lastKey.length && key.every((k, i) => k === lastKey![i])) return last;
    lastKey = key;
    last = buildTree({ sessions: likeList, git: opts.git }, opts.overrides ?? NO_OVERRIDES, opts.folds ?? NO_FOLDS, { root: opts.root });
    return last;
  };
}

/** The Spaces tree for these sessions, rebuilt only when an input's identity changes. */
export function useTree(sessions: readonly SessionSource[], opts: TreeOptions = {}): Tree {
  const memo = useRef<ReturnType<typeof createTreeMemo> | undefined>(undefined);
  memo.current ??= createTreeMemo();
  return memo.current(sessions, opts);
}
