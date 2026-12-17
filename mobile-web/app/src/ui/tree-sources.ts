import type { MachineSession } from "../core";
import type { SessionSource } from "./use-tree";

const adapted = new WeakMap<object, SessionSource["state"]>();

/**
 * `SessionState.meta` is keyed by machine (`""` for the core's own); the tree reads one space-meta
 * value per session. Until the tree reads the keyed record, hand it the core's own document.
 * The adapted state keeps its identity while the session's state does, so the tree stays memoized.
 */
export function sourcesOf(sessions: readonly MachineSession[]): SessionSource[] {
  return sessions.map((s) => {
    let state = adapted.get(s.state);
    if (!state) {
      state = { ...s.state, meta: (s.state.meta as Record<string, unknown>)[""] } as SessionSource["state"];
      adapted.set(s.state, state);
    }
    return { config: s.config, state };
  });
}
