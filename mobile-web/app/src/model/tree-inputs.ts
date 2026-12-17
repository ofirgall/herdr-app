/**
 * What `buildTree` reads. Structural types: they match `MachineSession.state` (plus A2's `meta` and
 * `prs`) without importing the session, so this compiles whatever core changes are merged.
 */
import type { TerminalRecord } from "../core/events";
import type { AgentRow } from "../core/labels";
import type { Layout } from "../core/layout";

/** One stored machine's session, as the tree needs it. */
export interface SessionLike {
  /** The machine store's id (`MachineConfig.id`). */
  id: string;
  /** Its name (`MachineConfig.name`). */
  name: string;
  status?: { kind: string; reason?: string; message?: string };
  terminals: readonly TerminalRecord[];
  /** The core's own layout followed by the layouts of the machines it reaches (spaces carry `machine`). */
  layout: Layout;
  remotes?: readonly { name: string; state: string; connected: boolean; reason?: string }[];
  /** Agent rows as the session derived them (with our pending `seen`); computed from `terminals` when absent. */
  rows?: readonly AgentRow[];
  /**
   * The space-meta documents (`herdr.space-meta`, else `ofir.space-meta`) by machine: this core's under `""`,
   * each reached machine's under its name (as `SessionState.meta`). A machine without one has no key: no groups, no nesting.
   */
  meta?: Readonly<Record<string, unknown>>;
  /** `herdr.pull-requests` (else `ofir.pull-requests`) value; absent: no PR tokens. */
  prs?: unknown;
  /**
   * Space ids (qualified for another machine's) opened on this phone: the "new" mark ends there.
   * Kept by the override store in this session's scope; the phone never writes `herdr.fresh`.
   */
  openedOnPhone?: ReadonlySet<string>;
}

/** What the host's `places` say about a checkout. */
export interface GitInfoLike {
  repo?: string | null;
  linked?: boolean;
  branch?: string | null;
  ahead?: number;
  behind?: number;
}

export interface GitSource {
  /** A space's checkout (by the app's space id). */
  space?(spaceId: string): GitInfoLike | null | undefined;
  /** An agent terminal's own checkout (its pane's folder). */
  agent?(address: string): GitInfoLike | null | undefined;
  /** The checkout folder holding `folder` on the machine of space `spaceId`: git's top, or undefined when unknown. */
  top?(spaceId: string, folder: string): string | undefined;
}

/** An ez create in flight (or just failed) that has no space yet: shown after its repo's worktrees. */
export interface CreatingInput {
  id: string;
  name: string;
  /** The repo folder it is made from; the space with this folder gets the row. */
  repo: string;
  stage?: string | null;
  failed?: boolean;
}

/** What the host knows that the tree draws (all optional: without a host the tree has fewer fields). */
export interface HostTree {
  creating?: readonly CreatingInput[];
  /** Watched commands the host knows (by the phone's terminal address), besides the `herdr.watch` label. */
  watched?: (address: string) => boolean;
}

export interface TreeInputs {
  sessions: readonly SessionLike[];
  git?: GitSource;
  host?: HostTree;
}
