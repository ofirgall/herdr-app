/**
 * The Spaces tree: what `buildTree` (tree.ts) returns and the screens draw. Plain data, no DOM.
 * Missing inputs leave optional fields out; they never make the tree throw.
 */
import type { Group } from "../core/labels";
import type { Op } from "../layout-overrides/types";

/** Status words of the shared model (`URGENCY`): needs-you (blocked/error) counts as "blocked". */
export type TreeStatus = "blocked" | "working" | "done" | "idle";

export interface StatusCount { status: TreeStatus; count: number }

/** What is under a node, folded or not. `blocked` is what folding must never hide. */
export interface Summary {
  /** Per status, most urgent first (shared `statusSummary`). */
  counts: StatusCount[];
  agents: number;
  blocked: number;
  /** Spaces in it (worktrees and pending ones included). */
  spaces: number;
}

/** One PR token as `prTokens` gives it (glyph, tone, tip), or the `#N` token (`kind: "id"`, has `url`). */
export interface PrToken {
  kind: string;
  text: string;
  tone: string;
  tip: string;
  /** The theme color name the token is drawn in (`ci_fail`, `human_threads`, ...). */
  color?: string;
  count?: number;
  pulse?: boolean;
  url?: string | null;
}

/** The PR a branch has: at most three most urgent glyphs and `#N`. */
export interface PrInfo {
  number: number;
  title?: string;
  url?: string | null;
  tokens: PrToken[];
}

export interface Review { left: number; total: number }

export interface AgentNode {
  kind: "agent";
  /** `a:<address>` */
  key: string;
  machineId: string;
  address: string;
  /** Pane name, else named tab, else program. */
  name: string;
  program: string;
  title: string;
  /** Line 2: the title when it adds to the name, else the program. */
  detail: string;
  status: TreeStatus;
  group: Group;
  /** The status word as the core reports it (`blocked`, `error`, `working`, ...). */
  word: string;
  since?: number;
  review?: Review;
  /** Its own checkout's PR, when that branch differs from its space's. */
  pr?: PrInfo;
  /** Web links from `herdr.link.*` / `ofir.link.*`: token → URL. */
  links?: Record<string, string>;
  pinned: boolean;
  /** The computer focuses it (filled by a later task; absent without information). */
  focused?: boolean;
  /** Watched command (filled by a later task). */
  bell?: boolean;
  /** Running subagents / shells (filled by a later task from the host). */
  subagents?: number;
  shells?: number;
  /** Which tab holds it, when the layout says. */
  tab?: string;
}

/** A terminal with `codediff.*` labels that is not an agent. */
export interface ReviewNode {
  kind: "review";
  key: string;
  machineId: string;
  address: string;
  name: string;
  review: Review;
}

/** An ez create job, after its repo's worktrees (filled by a later task). */
export interface CreatingNode {
  kind: "creating";
  key: string;
  name: string;
  stage?: string;
  failed?: boolean;
}

/** "N worktrees nested deeper", in a depth-2 card. Tapping opens the tree rooted at `root`. */
export interface DeeperNode {
  kind: "deeper";
  key: string;
  /** The depth-2 space whose children these are (route `#/spaces/<m>/<root>`). */
  root: string;
  /** Worktrees below it, all levels. */
  count: number;
  summary: Summary;
}

/** A tab a labeled terminal will make once the computer adopts it. */
export interface PendingTab {
  id: string;
  name: string;
  terminals: string[];
}

export interface SpaceFields {
  /** `s:<id>` */
  key: string;
  /** The space's id as the app names it (`mb-air/<id>` for another machine's). */
  id: string;
  machineId: string;
  /** The remote machine whose space it is; absent for the core's own. */
  machine?: string;
  name: string;
  folder: string;
  /** 0 for a root, up to 2 (rooted trees start again at 0). */
  depth: number;
  /** Worktree: nested under another space. */
  worktree: boolean;
  /** Git state when the host knows it. */
  branch?: string;
  ahead?: number;
  behind?: number;
  pr?: PrInfo;
  /** Green "new" card: a phone-made space not yet opened anywhere. */
  fresh?: boolean;
  /** The computer's active space (filled by a later task). */
  active?: boolean;
  bell?: boolean;
  /** Group id of the family's root, null when ungrouped (only set on roots). */
  group?: string | null;
  /** Pinned on this phone (only set on roots; the card is in `Tree.pinned`, except in `flat` trees). */
  pinned?: true;
  /** Minimized, on the computer or on this phone (listed under "+N more" except in a `flat` tree). */
  minimized?: true;
  folded: boolean;
  /** Agents then review rows, in tab order. Empty while folded. */
  rows: (AgentNode | ReviewNode)[];
  /** Nested worktrees, pending children, "more" and "deeper" rows, creating rows. Empty while folded. */
  children: SpaceChild[];
  pendingTabs: PendingTab[];
  /** Everything under it, folded or not. */
  summary: Summary;
  /** Links from space-meta: token → URL. */
  links?: Record<string, string>;
}

export interface SpaceNode extends SpaceFields { kind: "space" }

/** A space the computer has not adopted yet (a live terminal labeled `herdr.space` the layout lacks). */
export interface PendingNode extends SpaceFields { kind: "pending" }

/** "+N more spaces" / "+N more groups": minimized items, kept with their own status counts. */
export interface MoreNode {
  kind: "more";
  key: string;
  what: "spaces" | "groups";
  items: (SpaceNode | PendingNode | GroupNode)[];
  summary: Summary;
  /** Something in it is hidden by a change made on this phone (the computer shows it). */
  phone?: true;
}

export type SpaceChild = SpaceNode | PendingNode | MoreNode | DeeperNode | CreatingNode;

export interface GroupNode {
  kind: "group";
  /** `g:<machine key>:<id>`, `g:<machine key>:ungrouped` */
  key: string;
  /** Null for Ungrouped. */
  id: string | null;
  name: string;
  ungrouped: boolean;
  /** Minimized on the computer (such a group sits in the machine's "more groups" row). */
  minimized: boolean;
  folded: boolean;
  /** "empty": it has no spaces. */
  empty: boolean;
  /** A group that exists on this phone only. */
  phone?: true;
  /** Its spaces (roots with their nesting) and a "more spaces" row last. Empty while folded. */
  children: (SpaceNode | PendingNode | MoreNode)[];
  summary: Summary;
}

export interface MachineNode {
  kind: "machine";
  /** `m:<store id>` or `m:<store id>>remote`. */
  key: string;
  /** The stored machine (the session) holding the data. */
  machineId: string;
  /** Remote machine name reached through it; null for the core's own. */
  machine: string | null;
  name: string;
  /** The session's name for a remote machine ("through mbp"). */
  via?: string;
  /** Session status kind (`connected`, `connecting`, `unreachable`...) or the remote's `state`. */
  connection: string;
  /** Why it is not connected, when known. */
  reason?: string;
  connected: boolean;
  folded: boolean;
  /** The machine has no spaces at all. */
  empty: boolean;
  /** Groups (or the spaces directly, with no groups), then "more groups". Empty while folded. */
  children: (GroupNode | SpaceNode | PendingNode | MoreNode)[];
  summary: Summary;
}

export type TreeNode = MachineNode | GroupNode | SpaceNode | PendingNode | MoreNode | DeeperNode | CreatingNode | AgentNode | ReviewNode;

export interface Tree {
  /** Machine sections in order: each session's own core, then the machines it reaches. Empty when rooted. */
  machines: MachineNode[];
  /** Set by `buildTree(…, {root})`: that space as a full card at depth 0. */
  rooted?: SpaceNode | PendingNode;
  /** Everything, for the Spaces subtitle ("7 agents · 1 blocked"). */
  summary: Summary;
  /** "Pinned on this phone": pinned spaces across machines, in machine order then pin order. Absent without pins. */
  pinned?: (SpaceNode | PendingNode)[];
  /** Phone changes that took effect (the pill shows when above 0; folding never counts). */
  phoneChanges: number;
  /** Changes whose target the computer no longer has, per scope, with the ones safe to prune. */
  dropped: DroppedOps[];
}

/** Phone changes of one scope (`targetKey(machineId, on)`) that name something gone from the computer. */
export interface DroppedOps {
  scope: string;
  machineId: string;
  ops: Op[];
  /**
   * The ones to remove from storage now: only while the machine is connected and the documents they
   * rest on were read (layout; space-meta too for changes about groups).
   */
  prunable: Op[];
}

/** Folded nodes by key (`m:…`, `g:…`, `s:…`). */
export type Folds = Readonly<Record<string, true>>;

/** The phone's changes (order, groups, pins, minimize) by scope (`targetKey(machineId, on)`). */
export type Overrides = Readonly<Record<string, readonly Op[]>>;

export interface BuildOptions {
  /** A (qualified) space id: return only that subtree, depth reset to 0. */
  root?: string;
  /**
   * For the Arrange screen, which draws every space and group once where it is ordered: pinned spaces
   * stay in their place, minimized spaces and groups are not folded into "+N more" rows (they carry `minimized`).
   */
  flat?: boolean;
}

/** Deepest worktree level drawn inline; deeper ones fold into a `deeper` row (design D6). */
export const MAX_DEPTH = 2;
