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
import { agentPrBranch, prsByBranch, prTokens } from "@herdr/agent-model/pull-requests.js";
import { freshSpaces, LABELS, pendingSpaces } from "@herdr/agent-model/adoption.js";
import { reviewProgress, statusSummary } from "@herdr/agent-model/status.js";
import { nestSpaces } from "@herdr/agent-model/space-tree.js";
import {
  groupOf as metaGroupOf, groupsOf, minimizedSet, orderByGroups, parentsOf, spaceLinks,
} from "@herdr/agent-model/space-meta.js";
import type { TerminalRecord } from "../core/events";
import { agentRows, originOf, type AgentRow, type Group } from "../core/labels";
import { localId, qualify, type SpaceInfo } from "../core/layout";
import type { GitInfoLike, SessionLike, TreeInputs } from "./tree-inputs";
import {
  MAX_DEPTH,
  type AgentNode, type BuildOptions, type Folds, type GroupNode, type MachineNode, type MoreNode,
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
  const tokens = headerTokens(prTokens(pr) as PrToken[]);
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
  folds: Folds;
  records: Map<string, TerminalRecord>;
  rowsBy: Map<string, AgentRow>;
  fresh: Record<string, string[]>;
  minimized: Set<string>;
  /** item id → its child items, in order. */
  kids: Map<string, Item[]>;
  parents: Record<string, string | false>;
}

const gitOf = (g: GitInfoLike | null | undefined) => (g ? g : null);

function agentNode(ctx: Ctx, row: AgentRow, tabName: string, tabId: string | undefined, spaceGit: GitInfoLike | null): AgentNode {
  const rec = ctx.records.get(row.address);
  const name = tabName || row.program || "agent";
  const title = row.title.trim();
  const detail = title && title.toLowerCase() !== name.toLowerCase() && title !== row.program ? title : row.program;
  const review = reviewProgress(rec?.labels);
  const links = agentLinks(rec?.labels);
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
    ...(tabId ? { tab: tabId } : {}),
  };
}

function buildSpace(ctx: Ctx, item: Item, depth: number, isRoot: boolean): SpaceNode | PendingNode {
  const { session } = ctx;
  const spaceGit = gitOf(ctx.git?.space?.(item.id));
  const rows: (AgentNode | ReviewNode)[] = [];
  const seen = new Set<string>();
  const place = (address: string, tabName: string, tabId?: string) => {
    if (seen.has(address)) return;
    seen.add(address);
    const row = ctx.rowsBy.get(address);
    if (row) { rows.push(agentNode(ctx, row, tabName, tabId, spaceGit)); return; }
    const rec = ctx.records.get(address);
    const review = rec && rec.state === "live" ? reviewProgress(rec.labels) : null;
    if (rec && review) {
      rows.push({ kind: "review", key: `r:${address}`, machineId: session.id, address, name: tabName || "Review", review });
    }
  };
  for (const tab of item.space?.tabs ?? []) for (const a of tab.terminals) place(a, tab.name, tab.id);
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
    children = listWithMore(`s:${item.id}`, built, ctx.minimized);
  }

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
    folded, rows: folded ? [] : rows, children: folded ? [] : children, pendingTabs: item.pendingTabs,
    summary, ...(Object.keys(links).length ? { links } : {}),
  };
  return { kind: item.pending ? "pending" : "space", ...fields } as SpaceNode | PendingNode;
}

/** Spaces in order; the minimized ones leave the list and come back as one "+N more spaces" row. */
function listWithMore<T extends SpaceNode | PendingNode>(key: string, nodes: T[], minimized?: Set<string>): (T | MoreNode)[] {
  const min = minimized ?? new Set<string>();
  const shown = nodes.filter((n) => !min.has(n.id));
  const hidden = nodes.filter((n) => min.has(n.id));
  if (!hidden.length) return shown;
  return [...shown, { kind: "more", key: `more:${key}`, what: "spaces", items: hidden, summary: mergeSummaries(hidden.map((h) => h.summary)) }];
}

/** The terminals of a session that are labeled for a space, shaped as the adoption helpers read them. */
function labeledTerminals(session: SessionLike) {
  return session.terminals
    .filter((t) => t.state === "live" && typeof t.labels?.[LABELS.space] === "string" && t.labels[LABELS.space] !== "")
    .map((t) => ({ address: t.address, machine: originOf(t.address) ?? null, labels: t.labels, cwd: t.cwd, foreground: t.foreground }));
}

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

function buildSession(session: SessionLike, inputs: TreeInputs, folds: Folds, only?: string): { machines: MachineNode[]; found?: SpaceNode | PendingNode } {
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
  const meta = session.meta;
  const prs = session.prs ? prsByBranch(session.prs) : new Map<string, any>();
  const parents = parentsOf(meta) as Record<string, string | false>;
  const minimized = minimizedSet(meta) as Set<string>;
  const firstLabel = (addr: string | undefined, label: string) => (addr ? records.get(addr)?.labels?.[label] ?? "" : "");

  const machines: MachineNode[] = [];
  let found: SpaceNode | PendingNode | undefined;
  for (const sec of sectionsOf(session)) {
    const m = sec.machine;
    const items: Item[] = sec.spaces.map((space) => ({
      id: space.id, name: space.name, folder: space.folder, space, extra: [], pendingTabs: [], pending: false,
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
    const ctx: Ctx = {
      session, machine: m, meta, prs, git: inputs.git, folds, records, rowsBy, fresh: freshMap, minimized, kids, parents,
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

    const ordered = orderByGroups(flat, meta, { idOf: (r: any) => r.item.id, machineOf: () => m, depthOf: (r: any) => r.depth }) as typeof flat;
    const roots = ordered.filter((r) => r.depth === 0).map((r) => ({ node: buildSpace(ctx, r.item, 0, false) }));
    const groups = groupsOf(meta, m) as { id: string; name: string; minimized: boolean }[];
    const folded = folds[key] === true;
    let children: MachineNode["children"] = [];
    const spacesOf = (nodes: (SpaceNode | PendingNode)[], gkey: string) => listWithMore(gkey, nodes, minimized);

    if (!groups.length) {
      children = spacesOf(roots.map((r) => r.node), key);
    } else {
      const byGroup = new Map<string | null, (SpaceNode | PendingNode)[]>(groups.map((g) => [g.id, []] as const));
      byGroup.set(null, []);
      for (const r of roots) {
        const gid = metaGroupOf(meta, [], r.node.id) as string | null;
        const list = byGroup.get(gid && byGroup.has(gid) ? gid : null)!;
        r.node.group = gid && byGroup.has(gid) ? gid : null;
        list.push(r.node);
      }
      const groupNode = (id: string | null, name: string, minimizedGroup: boolean): GroupNode => {
        const gkey = `g:${key}:${id ?? "ungrouped"}`;
        const nodes = byGroup.get(id)!;
        const isFolded = id !== null && folds[gkey] === true;
        return {
          kind: "group", key: gkey, id, name, ungrouped: id === null, minimized: minimizedGroup, folded: isFolded,
          empty: nodes.length === 0, children: isFolded ? [] : spacesOf(nodes, gkey),
          summary: mergeSummaries(nodes.map((n) => n.summary)),
        };
      };
      const shown = groups.filter((g) => !g.minimized).map((g) => groupNode(g.id, g.name, false));
      const hidden = groups.filter((g) => g.minimized).map((g) => groupNode(g.id, g.name, true));
      children = [...shown, groupNode(null, "Ungrouped", false)];
      if (hidden.length) {
        children.push({ kind: "more", key: `more:${key}:groups`, what: "groups", items: hidden, summary: mergeSummaries(hidden.map((h) => h.summary)) });
      }
    }
    const summary = mergeSummaries(roots.map((r) => r.node.summary));
    machines.push({
      kind: "machine", key, machineId: session.id, machine: m, name: m ?? session.name,
      ...(m ? { via: session.name } : {}), connection, ...(reason ? { reason } : {}), connected, folded,
      empty: items.length === 0, children: folded ? [] : children, summary,
    });
  }
  return { machines, found };
}

/**
 * The tree of all sessions. `overrides` (phone order, groups, pins) is applied by a later task and
 * ignored for now; `folds` are the phone's folded nodes; `opts.root` returns one space's subtree.
 */
export function buildTree(inputs: TreeInputs, _overrides: Overrides = {}, folds: Folds = {}, opts: BuildOptions = {}): Tree {
  const machines: MachineNode[] = [];
  let rooted: SpaceNode | PendingNode | undefined;
  for (const session of inputs.sessions) {
    const r = buildSession(session, inputs, folds, opts.root);
    machines.push(...r.machines);
    rooted ??= r.found;
  }
  if (opts.root !== undefined) return { machines: [], ...(rooted ? { rooted } : {}), summary: rooted?.summary ?? EMPTY_SUMMARY };
  return { machines, summary: mergeSummaries(machines.map((m) => m.summary)) };
}
