/**
 * `buildTree`: the Spaces tree from every input, as one pure function (design D5, D6).
 *
 * machines (the session's own core, then the machines it reaches) → groups (when space-meta has
 * them) → spaces with worktree nesting → agent, review and "more" rows. Folding and minimizing
 * only change what is listed; every node keeps a `summary` of everything under it, so a blocked
 * agent is counted by every ancestor however folded.
 *
 * Reads only: nothing here writes a document. Missing inputs give fewer fields, never a throw.
 */
import { agentLinks } from "@herdr/agent-model/links.js";
import { scrubToken } from "./pr-glyphs";
import { agentPrBranch, prsByBranch, prTokens } from "@herdr/agent-model/pull-requests.js";
import { freshSpaces, LABELS, pendingSpaces } from "@herdr/agent-model/adoption.js";
import { isWatched } from "@herdr/agent-model/notify.js";
import { reviewProgress, statusSummary } from "@herdr/agent-model/status.js";
import { nestSpaces } from "@herdr/agent-model/space-tree.js";
import {
  groupOf as metaGroupOf, groupsOf, minimizedSet, parentsOf, spaceLinks,
} from "@herdr/agent-model/space-meta.js";
import type { TerminalRecord } from "../core/events";
import { agentRows, originOf, type AgentRow, type Group } from "../core/labels";
import { spaceTitle } from "./space-title";
import { localId, qualify, type SpaceInfo } from "../core/layout";
import { targetKey } from "../core/machines";
import { applyOverrides, opNeedsGroups, type BaseGroup, type BaseSpace } from "../layout-overrides/apply";
import type { Op } from "../layout-overrides/types";
import type { GitInfoLike, SessionLike, TreeInputs } from "./tree-inputs";
import {
  MAX_DEPTH,
  type AgentNode, type BuildOptions, type DroppedOps, type Folds, type GroupNode, type MachineNode, type MoreNode,
  type Overrides, type PendingNode, type PendingTab, type PrInfo, type PrToken, type ReviewNode,
  type SpaceChild, type SpaceFields, type SpaceNode, type StatusCount, type Summary, type Tree, type TreeStatus,
} from "./tree-types";

const EMPTY_SUMMARY: Summary = { counts: [], agents: 0, blocked: 0, spaces: 0 };
const ORDER: TreeStatus[] = ["blocked", "working", "done", "idle"];

/** Sums summaries (counts stay most urgent first). */
export function mergeSummaries(list: readonly Summary[]): Summary {
  const by: Record<string, number> = {};
  let agents = 0;
  let spaces = 0;
  for (const s of list) {
    agents += s.agents;
    spaces += s.spaces;
    for (const c of s.counts) by[c.status] = (by[c.status] ?? 0) + c.count;
  }
  const counts = ORDER.filter((s) => by[s]).map((status) => ({ status, count: by[status] }));
  return { counts, agents, blocked: by.blocked ?? 0, spaces };
}

const statusOf = (g: Group): TreeStatus => (g === "needs-you" ? "blocked" : g);
const folderName = (folder: string) => folder.split(/[/\\]/).filter(Boolean).pop() ?? folder;

/** A PR's tokens cut to the header's budget: the three most urgent glyphs (kept in token order), then `#N`. */
const URGENT = ["conflict", "ci_fail", "changes", "human_threads", "bot_threads", "ci_run", "review", "ci_pass", "approved"];
export function headerTokens(tokens: readonly PrToken[]): PrToken[] {
  const id = tokens.filter((t) => t.kind === "id");
  const glyphs = tokens.filter((t) => t.kind !== "id");
  const rank = (t: PrToken) => {
    const i = URGENT.indexOf(t.color ?? t.kind);
    return i < 0 ? URGENT.length : i;
  };
  const keep = new Set([...glyphs].sort((a, b) => rank(a) - rank(b)).slice(0, 3));
  return [...glyphs.filter((t) => keep.has(t)), ...id];
}

function prInfo(pr: any): PrInfo | undefined {
  if (!pr || typeof pr.number !== "number") return undefined;
  const tokens = headerTokens((prTokens(pr) as PrToken[]).map(scrubToken));
  return { number: pr.number, ...(pr.title ? { title: String(pr.title) } : {}), url: pr.url || null, tokens };
}

interface Item {
  id: string;
  name: string;
  folder: string;
  space?: SpaceInfo;
  /** Terminals the layout has not placed in this space yet (pending space, or labeled for a known one). */
  extra: string[];
  pendingTabs: PendingTab[];
  pending: boolean;
  parent?: string;
}

interface Ctx {
  session: SessionLike;
  machine: string | null;
  meta: unknown;
  prs: Map<string, any>;
  git: TreeInputs["git"];
  host: TreeInputs["host"];
  /** Creating rows already placed (a repo folder matches one space). */
  usedCreates: Set<string>;
  folds: Folds;
  records: Map<string, TerminalRecord>;
  rowsBy: Map<string, AgentRow>;
  fresh: Record<string, string[]>;
  minimized: Set<string>;
  /** Spaces minimized now; `minimized` above is empty in a `flat` tree, which lists them where they are ordered. */
  minimizedNow: Set<string>;
  /** Spaces hidden by a phone change (their "+N more" row carries the phone mark). */
  phoneMin: Set<string>;
  /** item id → its child items, in order. */
  kids: Map<string, Item[]>;
  parents: Record<string, string | false>;
}

const gitOf = (g: GitInfoLike | null | undefined) => (g ? g : null);

function agentNode(ctx: Ctx, row: AgentRow, tabName: string, tabId: string | undefined, spaceGit: GitInfoLike | null, focused = false): AgentNode {
  const rec = ctx.records.get(row.address);
  const name = tabName || row.program || "agent";
  const title = row.title.trim();
  const detail = title && title.toLowerCase() !== name.toLowerCase() && title !== row.program ? title : row.program;
  const review = reviewProgress(rec?.labels);
  const links = agentLinks(rec?.labels);
  const bell = isWatched(rec?.labels) || ctx.host?.watched?.(row.address) === true;
  const branch = agentPrBranch(gitOf(ctx.git?.agent?.(row.address)), spaceGit);
  const pr = branch ? prInfo(ctx.prs.get(branch)) : undefined;
  return {
    kind: "agent", key: `a:${row.address}`, machineId: ctx.session.id, address: row.address, name,
    program: row.program, title, detail, status: statusOf(row.group), group: row.group, word: row.status,
    ...(row.since !== undefined ? { since: row.since } : {}),
    ...(review ? { review } : {}),
    ...(pr ? { pr } : {}),
    ...(Object.keys(links).length ? { links } : {}),
    pinned: row.pinned,
    ...(bell ? { bell: true } : {}),
    ...(tabId ? { tab: tabId } : {}),
    ...(focused ? { focused: true } : {}),
  };
}

function buildSpace(ctx: Ctx, item: Item, depth: number, isRoot: boolean): SpaceNode | PendingNode {
  const { session } = ctx;
  const spaceGit = gitOf(ctx.git?.space?.(item.id));
  const rows: (AgentNode | ReviewNode)[] = [];
  const seen = new Set<string>();
  const place = (address: string, tabName: string, tabId?: string, focusedAt?: string) => {
    if (seen.has(address)) return;
    seen.add(address);
    const row = ctx.rowsBy.get(address);
    if (row) { rows.push(agentNode(ctx, row, tabName, tabId, spaceGit, focusedAt === address)); return; }
    const rec = ctx.records.get(address);
    const review = rec && rec.state === "live" ? reviewProgress(rec.labels) : null;
    if (rec && review) {
      rows.push({ kind: "review", key: `r:${address}`, machineId: session.id, address, name: tabName || "Review", review });
    }
  };
  for (const tab of item.space?.tabs ?? []) for (const a of tab.terminals) place(a, tab.name, tab.id, tab.focusedTerminal);
  for (const a of item.extra) place(a, "");
  const agents = rows.filter((r): r is AgentNode => r.kind === "agent");

  const folded = !isRoot && ctx.folds[`s:${item.id}`] === true;
  const built = (ctx.kids.get(item.id) ?? []).map((k) => buildSpace(ctx, k, depth + 1, false));
  const counts = statusSummary(agents) as StatusCount[];
  const own: Summary = { counts, agents: agents.length, blocked: counts.find((c) => c.status === "blocked")?.count ?? 0, spaces: 1 };
  const summary = mergeSummaries([own, ...built.map((b) => b.summary)]);

  let children: SpaceChild[] = [];
  if (depth >= MAX_DEPTH) {
    if (built.length) {
      const below = mergeSummaries(built.map((b) => b.summary));
      children.push({ kind: "deeper", key: `d:${item.id}`, root: item.id, count: below.spaces, summary: below });
    }
  } else {
    children = listWithMore(`s:${item.id}`, built, ctx.minimized, ctx.phoneMin);
  }

  // ez creates for this repo (host `creates`/`jobs`), after its worktrees; each is shown once.
  for (const c of ctx.host?.creating ?? []) {
    if (c.repo !== item.folder || ctx.usedCreates.has(c.id)) continue;
    ctx.usedCreates.add(c.id);
    children.push({ kind: "creating", key: `c:${c.id}`, name: c.name, ...(c.stage ? { stage: c.stage } : {}), ...(c.failed ? { failed: true } : {}) });
  }

  const bell = agents.some((a) => a.bell) || built.some((b) => b.bell);
  const branch = spaceGit?.branch || undefined;
  const pr = branch ? prInfo(ctx.prs.get(branch)) : undefined;
  const links = spaceLinks(ctx.meta, item.id) as Record<string, string>;
  const fresh = ctx.fresh[item.id] !== undefined && !ctx.session.openedOnPhone?.has(item.id);
  const fields: SpaceFields = {
    key: `s:${item.id}`, id: item.id, machineId: session.id, ...(ctx.machine ? { machine: ctx.machine } : {}),
    name: item.name, folder: item.folder, depth, worktree: depth > 0 || !!ctx.parents[item.id] || !!spaceGit?.linked,
    ...(branch ? { branch } : {}),
    ...(typeof spaceGit?.ahead === "number" ? { ahead: spaceGit.ahead } : {}),
    ...(typeof spaceGit?.behind === "number" ? { behind: spaceGit.behind } : {}),
    ...(pr ? { pr } : {}),
    ...(fresh ? { fresh: true } : {}),
    ...(bell ? { bell: true } : {}),
    ...(ctx.minimizedNow.has(item.id) ? { minimized: true as const } : {}),
    folded, rows: folded ? [] : rows, children: folded ? [] : children, pendingTabs: item.pendingTabs,
    summary, ...(Object.keys(links).length ? { links } : {}),
  };
  return { kind: item.pending ? "pending" : "space", ...fields } as SpaceNode | PendingNode;
}

/** Spaces in order; the minimized ones leave the list and come back as one "+N more spaces" row. */
function listWithMore<T extends SpaceNode | PendingNode>(key: string, nodes: T[], minimized?: Set<string>, phoneMin?: Set<string>): (T | MoreNode)[] {
  const min = minimized ?? new Set<string>();
  const shown = nodes.filter((n) => !min.has(n.id));
  const hidden = nodes.filter((n) => min.has(n.id));
  if (!hidden.length) return shown;
  const phone = hidden.some((h) => phoneMin?.has(h.id));
  return [...shown, { kind: "more", key: `more:${key}`, what: "spaces", items: hidden, summary: mergeSummaries(hidden.map((h) => h.summary)), ...(phone ? { phone: true as const } : {}) }];
}

/** The terminals of a session that are labeled for a space, shaped as the adoption helpers read them. */
function labeledTerminals(session: SessionLike) {
  return session.terminals
    .filter((t) => t.state === "live" && typeof t.labels?.[LABELS.space] === "string" && t.labels[LABELS.space] !== "")
    .map((t) => ({ address: t.address, machine: originOf(t.address) ?? null, labels: t.labels, cwd: t.cwd, foreground: t.foreground }));
}

/** A document with its spaces' ids (and the parents they name) qualified `<machine>/<id>`, as the layout has them. */
function qualifyMeta(doc: any, m: string): unknown {
  const q = (id: unknown) => (typeof id === "string" ? qualify(id, m) : id);
  const spaces: Record<string, unknown> = {};
  const src = doc?.spaces && typeof doc.spaces === "object" && !Array.isArray(doc.spaces) ? doc.spaces : {};
  for (const [id, v] of Object.entries<any>(src)) spaces[qualify(id, m)] = v && typeof v === "object" && typeof v.parent === "string" ? { ...v, parent: q(v.parent) } : v;
  return { ...doc, spaces };
}

/**
 * The space-meta a machine's section reads. A reached machine's own document (its spaces qualified, its groups
 * are its own); without one, this core's document and the groups it holds for that machine.
 */
function sectionMeta(session: SessionLike, m: string | null): { meta: unknown; groupMachine: string | null } {
  const docs = session.meta ?? {};
  if (m === null) return { meta: docs[""], groupMachine: null };
  const own = docs[m];
  return own && typeof own === "object" ? { meta: qualifyMeta(own, m), groupMachine: null } : { meta: docs[""], groupMachine: m };
}

const hasMeta = (session: SessionLike, m: string | null): boolean => (session.meta ?? {})[m ?? ""] !== undefined || (m !== null && (session.meta ?? {})[""] !== undefined);

interface Section { machine: string | null; spaces: SpaceInfo[] }

function sectionsOf(session: SessionLike): Section[] {
  const out: Section[] = [{ machine: null, spaces: [] }];
  const at = (m: string | null) => {
    let s = out.find((x) => x.machine === m);
    if (!s) out.push((s = { machine: m, spaces: [] }));
    return s;
  };
  for (const r of session.remotes ?? []) at(r.name);
  for (const sp of session.layout.spaces) at(sp.machine ?? null).spaces.push(sp);
  return out;
}

interface SessionResult {
  machines: MachineNode[];
  found?: SpaceNode | PendingNode;
  pinned: (SpaceNode | PendingNode)[];
  changes: number;
  dropped: DroppedOps[];
}

function buildSession(session: SessionLike, inputs: TreeInputs, usedCreates: Set<string>, overrides: Overrides, folds: Folds, opts: BuildOptions): SessionResult {
  const only = opts.root;
  const records = new Map(session.terminals.map((t) => [t.address, t] as const));
  const rowList = session.rows ?? agentRows({ id: session.id, name: session.name }, session.terminals, { layout: session.layout });
  const rowsBy = new Map(rowList.map((r) => [r.address, r] as const));
  const labeled = labeledTerminals(session);
  const layoutArg = {
    spaces: session.layout.spaces.map((s) => ({
      id: s.id, machine: s.machine ?? null,
      tabs: s.tabs.map((t) => ({ id: t.id, panes: t.terminals.map((terminal) => ({ terminal })) })),
    })),
  };
  const pendings = labeled.length ? pendingSpaces(layoutArg, labeled) : [];
  const freshMap = labeled.length ? freshSpaces(labeled) : {};
  const prs = session.prs ? prsByBranch(session.prs) : new Map<string, any>();
  const firstLabel = (addr: string | undefined, label: string) => (addr ? records.get(addr)?.labels?.[label] ?? "" : "");

  const machines: MachineNode[] = [];
  const pinnedOut: (SpaceNode | PendingNode)[] = [];
  const droppedOut: DroppedOps[] = [];
  let changes = 0;
  let found: SpaceNode | PendingNode | undefined;
  for (const sec of sectionsOf(session)) {
    const m = sec.machine;
    const { meta, groupMachine } = sectionMeta(session, m);
    const parents = parentsOf(meta) as Record<string, string | false>;
    const metaMinimized = minimizedSet(meta) as Set<string>;
    const items: Item[] = sec.spaces.map((space) => ({
      id: space.id, name: spaceTitle(space, records, inputs.git), folder: space.folder, space, extra: [], pendingTabs: [], pending: false,
    }));
    const byId = new Map(items.map((i) => [i.id, i] as const));
    for (const p of pendings.filter((x: any) => (x.machine ?? null) === m)) {
      const addrs = p.tabs.flatMap((t: any) => t.terminals as string[]);
      const pendingTabs = p.tabs.filter((t: any) => !t.exists).map((t: any) => ({ id: t.id, name: t.name ?? "", terminals: t.terminals }));
      const known = byId.get(p.id);
      if (known) {
        known.extra.push(...addrs);
        known.pendingTabs.push(...pendingTabs);
        continue;
      }
      const parentLabel = firstLabel(addrs[0], LABELS.parent);
      const item: Item = {
        id: p.id, name: p.name || folderName(p.folder), folder: p.folder, extra: addrs, pendingTabs, pending: true,
        ...(parentLabel ? { parent: qualify(localId(parentLabel, m), m) } : {}),
      };
      items.push(item);
      byId.set(item.id, item);
    }

    const flat = nestSpaces(items, {
      idOf: (i: Item) => i.id,
      gitOf: (i: Item) => {
        const g = inputs.git?.space?.(i.id);
        return g?.repo ? { repo: g.repo, linked: !!g.linked } : null;
      },
      parentOf: (i: Item) => (i.pending ? i.parent ?? null : parents[i.id] ?? null),
    });
    const kids = new Map<string, Item[]>();
    for (const r of flat) if (r.parent) (kids.get(r.parent) ?? kids.set(r.parent, []).get(r.parent)!).push(r.item);

    // The computer's layout of this machine, then the phone's changes on top.
    const baseGroups = groupsOf(meta, groupMachine) as BaseGroup[];
    const known = new Set(baseGroups.map((g) => g.id));
    const baseSpaces: BaseSpace[] = flat.map((r) => {
      const gid = r.depth === 0 ? (metaGroupOf(meta, [], r.item.id) as string | null) : null;
      return { id: r.item.id, root: r.depth === 0, group: gid && known.has(gid) ? gid : null, minimized: metaMinimized.has(r.item.id) };
    });
    const scope = targetKey(session.id, m);
    const ops: readonly Op[] = overrides[scope] ?? [];
    const applied = applyOverrides({ groups: baseGroups, spaces: baseSpaces }, ops);
    const ap = applied.tree;
    const ctx: Ctx = {
      session, machine: m, meta, prs, git: inputs.git, host: inputs.host, usedCreates, folds, records, rowsBy, fresh: freshMap, minimized: opts.flat ? new Set() : ap.minimized, minimizedNow: ap.minimized, phoneMin: ap.phoneMinimized, kids, parents,
    };

    if (only !== undefined) {
      const hit = byId.get(only);
      if (hit) found = buildSpace(ctx, hit, 0, true);
      continue;
    }

    const key = `m:${session.id}${m ? `>${m}` : ""}`;
    const remote = m ? session.remotes?.find((r) => r.name === m) : undefined;
    const connection = m ? remote?.state ?? "unknown" : session.status?.kind ?? "connecting";
    const connected = m ? remote?.connected ?? false : session.status?.kind === "connected";
    const reason = m ? remote?.reason : session.status?.reason ?? session.status?.message;

    changes += applied.live.length;
    if (applied.dropped.length) {
      // Only a connected machine whose layout was read (and, for groups, its space-meta) loses changes.
      const layoutRead = session.status?.kind === "connected" && connected && (m ? sec.spaces.length > 0 : session.layout.version > 0);
      const prunable = layoutRead ? applied.dropped.filter((o) => !opNeedsGroups(o) || hasMeta(session, m)) : [];
      droppedOut.push({ scope, machineId: session.id, ops: applied.dropped, prunable });
    }

    const nodeById = new Map<string, SpaceNode | PendingNode>();
    for (const r of flat) if (r.depth === 0) nodeById.set(r.item.id, buildSpace(ctx, r.item, 0, false) as SpaceNode | PendingNode);
    const rootNodes = [...nodeById.values()];
    const pinnedIds = new Set(opts.flat ? [] : ap.pinned);
    for (const id of ap.pinned) {
      const n = nodeById.get(id);
      if (n) { n.pinned = true; if (!opts.flat) pinnedOut.push(n); }
    }
    const roots = ap.spaces.filter((s) => s.root && !pinnedIds.has(s.id)).map((s) => ({ node: nodeById.get(s.id)!, group: s.group }));
    const groups = ap.groups;
    const folded = folds[key] === true;
    let children: MachineNode["children"] = [];
    const spacesOf = (nodes: (SpaceNode | PendingNode)[], gkey: string) => listWithMore(gkey, nodes, ctx.minimized, ap.phoneMinimized);

    if (!groups.length) {
      children = spacesOf(roots.map((r) => r.node), key);
    } else {
      const byGroup = new Map<string | null, (SpaceNode | PendingNode)[]>(groups.map((g) => [g.id, []] as const));
      byGroup.set(null, []);
      for (const r of roots) {
        r.node.group = r.group;
        byGroup.get(r.group)!.push(r.node);
      }
      const groupNode = (id: string | null, name: string, minimizedGroup: boolean, phone = false): GroupNode => {
        const gkey = `g:${key}:${id ?? "ungrouped"}`;
        const nodes = byGroup.get(id)!;
        const isFolded = id !== null && folds[gkey] === true;
        return {
          kind: "group", key: gkey, id, name, ungrouped: id === null, minimized: minimizedGroup, folded: isFolded,
          empty: nodes.length === 0, children: isFolded ? [] : spacesOf(nodes, gkey),
          summary: mergeSummaries(nodes.map((n) => n.summary)), ...(phone ? { phone: true as const } : {}),
        };
      };
      // a `flat` tree keeps minimized groups in their place
      const away = (g: { minimized: boolean }) => g.minimized && !opts.flat;
      const shown = groups.filter((g) => !away(g)).map((g) => groupNode(g.id, g.name, g.minimized, g.phone));
      const hidden = groups.filter(away).map((g) => groupNode(g.id, g.name, true, g.phone));
      children = [...shown, groupNode(null, "Ungrouped", false)];
      if (hidden.length) {
        const phone = hidden.some((g) => ap.phoneMinimized.has(g.id as string));
        children.push({
          kind: "more", key: `more:${key}:groups`, what: "groups", items: hidden, summary: mergeSummaries(hidden.map((h) => h.summary)),
          ...(phone ? { phone: true as const } : {}),
        });
      }
    }
    const summary = mergeSummaries(rootNodes.map((n) => n.summary));
    machines.push({
      kind: "machine", key, machineId: session.id, machine: m, name: m ?? session.name,
      ...(m ? { via: session.name } : {}), connection, ...(reason ? { reason } : {}), connected, folded,
      empty: items.length === 0, children: folded ? [] : children, summary,
    });
  }
  return { machines, found, pinned: pinnedOut, changes, dropped: droppedOut };
}

/**
 * The tree of all sessions. `overrides` (the phone's order, groups, pins, minimize; by scope) are applied
 * on top of the computer's layout; `folds` are the phone's folded nodes; `opts.root` returns one space's subtree.
 */
export function buildTree(inputs: TreeInputs, overrides: Overrides = {}, folds: Folds = {}, opts: BuildOptions = {}): Tree {
  const machines: MachineNode[] = [];
  const pinned: (SpaceNode | PendingNode)[] = [];
  const dropped: DroppedOps[] = [];
  let changes = 0;
  let rooted: SpaceNode | PendingNode | undefined;
  const usedCreates = new Set<string>();
  for (const session of inputs.sessions) {
    const r = buildSession(session, inputs, usedCreates, overrides, folds, opts);
    machines.push(...r.machines);
    pinned.push(...r.pinned);
    dropped.push(...r.dropped);
    changes += r.changes;
    rooted ??= r.found;
  }
  if (opts.root !== undefined) return { machines: [], ...(rooted ? { rooted } : {}), summary: rooted?.summary ?? EMPTY_SUMMARY, phoneChanges: 0, dropped: [] };
  return { machines, ...(pinned.length ? { pinned } : {}), summary: mergeSummaries(machines.map((m) => m.summary)), phoneChanges: changes, dropped };
}
