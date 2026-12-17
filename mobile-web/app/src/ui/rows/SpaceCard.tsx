/** The Spaces tree's space card and the rows inside it (ux-spec 3.1, 3.2, 3.5, 3.7). */
import type { AgentNode, DeeperNode, GroupNode, MoreNode, PendingNode, ReviewNode, SpaceChild, SpaceNode } from "../../model/tree-types";
import { targetKey } from "../../core";
import { Icon, Sheet } from "../components";
import { longPress } from "../hooks";
import { usePhoneLayout } from "../phone-layout";
import { navigate } from "../route";
import { useAgentLinks } from "../open-agent";
import { newAgentHref } from "../screens/NewAgent";
import { closeSheet, openSheet } from "../sheets";
import { openGroupSheet } from "../sheets/GroupSheet";
import { openSpaceSheet } from "../sheets/SpaceSheet";
import { AgentRow, viewOfNode } from "./AgentRow";
import { CreatingRow } from "./CreatingRow";
import { LinkTokens, PrTokens, StatusCounts, stop } from "./Tokens";

/** What every row of one screen shares. */
export interface TreeCtx {
  now: number;
  /** The machine's writing buttons work (connected). */
  writable: (machineId: string) => boolean;
  toggleFold: (key: string) => void;
  /** Subagent and shell lines of this agent (by `a:` key) are unfolded. */
  linesOpen: (key: string) => boolean;
  toggleLines: (key: string) => void;
  /** The agent to flash ("machineId/address"). */
  flash?: string;
  /** The card or header to flash when the agent itself is hidden by a fold. */
  flashKey?: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function ReviewRow({ node }: { node: ReviewNode }) {
  const links = useAgentLinks();
  const done = node.review.left === 0;
  return (
    <a class="rrow" href={links.href(node.machineId, node.address)} data-key={node.key}
      title={`${node.name} review: ${node.review.left} of ${node.review.total} files left to review`}>
      <span class="rico">{Icon.review()}</span>
      <span class="rname">{node.name}</span>
      <span class={`review ${done ? "ok" : ""}`}>{done ? Icon.check() : `${node.review.left}/${node.review.total}`}</span>
    </a>
  );
}

function DeeperRow({ node, machineId }: { node: DeeperNode; machineId: string }) {
  return (
    <a class="deeper" href={`#/spaces/${encodeURIComponent(machineId)}/${encodeURIComponent(node.root)}`} data-key={node.key}>
      <span class="dtext">{plural(node.count, "worktree", "worktrees")} nested deeper</span>
      <StatusCounts counts={node.summary.counts} />
      {Icon.chevron()}
    </a>
  );
}

/** What the "+N more" sheet lists: each minimized space or group, with Restore (on this phone). */
function MinimizedSheet({ node, machineId, on }: { node: MoreNode; machineId: string; on?: string | null }) {
  const layout = usePhoneLayout();
  const restore = (it: MoreNode["items"][number]) => {
    const scope = it.kind === "group" ? targetKey(machineId, on) : targetKey(it.machineId, it.machine);
    layout.add(scope, { kind: "restore", target: it.kind === "group" ? it.id ?? "" : it.id, of: it.kind === "group" ? "group" : "space" });
  };
  return (
    <Sheet label="Minimized" onClose={closeSheet}>
      <h2>Minimized · {node.items.length}</h2>
      {node.items.map((it) => {
        const press = longPress(() => (it.kind === "group" ? openGroupSheet({ machineId, groupId: it.id ?? "" }) : openSpaceSheet({ machineId: it.machineId, spaceId: it.id })));
        return (
          <div class="min-item" key={it.key} data-key={it.key}
            onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
            <span class="mname">{it.name}</span>
            <StatusCounts counts={it.summary.counts} />
            <button class="btn" onClick={() => restore(it)}>Restore</button>
          </div>
        );
      })}
    </Sheet>
  );
}

export function MoreRow({ node, machineId, on }: { node: MoreNode; machineId: string; on?: string | null }) {
  const n = node.items.length;
  return (
    <button class="more-row" data-key={node.key} onClick={() => openSheet(<MinimizedSheet node={node} machineId={machineId} on={on} />)}>
      <span class="mtext">+{n} more {node.what === "groups" ? (n === 1 ? "group" : "groups") : (n === 1 ? "space" : "spaces")}{node.phone ? <span class="phone-mark" title="Hidden on this phone" aria-label="hidden on this phone">{Icon.phone()}</span> : null}</span>
      <StatusCounts counts={node.summary.counts} />
    </button>
  );
}

function SpaceHeader({ node, ctx }: { node: SpaceNode | PendingNode; ctx: TreeCtx }) {
  const pending = node.kind === "pending";
  const hasAgents = node.summary.agents > 0;
  const open = () => { if (!pending) navigate({ name: "space", machineId: node.machineId, spaceId: node.id }); };
  const sheet = () => openSpaceSheet({ machineId: node.machineId, spaceId: node.id });
  const press = longPress(sheet);
  const showBranch = node.branch && node.branch !== node.name;
  const line2 = node.branch !== undefined || node.ahead !== undefined
    ? <>{showBranch ? <span class="branch">{Icon.branch()}{node.branch}</span> : null}{node.ahead ? <span class="ahead">↑{node.ahead}</span> : null}{node.behind ? <span class="behind">↓{node.behind}</span> : null}</>
    : <span class="folder">{node.folder}</span>;
  return (
    <div class="thead" role={pending ? undefined : "link"} tabIndex={pending ? undefined : 0}
      onClick={() => { if (!press.consumed()) open(); }}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
      onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
      <div class="l1">
        <span class="sname">{node.name || "Untitled space"}</span>
        {node.bell ? <span class="sbell" aria-label="watched">{Icon.bell()}</span> : null}
        {node.fresh ? <span class="newtag">new</span> : null}
        <span class="grow" />
        {node.folded ? <StatusCounts counts={node.summary.counts} /> : null}
        {node.pr ? <PrTokens pr={node.pr} machineId={node.machineId} /> : null}
        <LinkTokens links={node.links} />
        <button class="plus-btn" aria-label={`New agent in ${node.name}`} disabled={!ctx.writable(node.machineId)} onPointerDown={stop}
          onClick={(e) => { e.stopPropagation(); navigate(newAgentHref(targetKey(node.machineId, node.machine), node.id)); }}>{Icon.plus()}</button>
        {hasAgents ? (
          <button class="fold-btn" aria-label={node.folded ? "Show agents" : "Hide agents"} aria-expanded={!node.folded} onPointerDown={stop}
            onClick={(e) => { e.stopPropagation(); ctx.toggleFold(node.key); }}>{Icon.chevron()}</button>
        ) : null}
      </div>
      <div class="l2">{line2}{pending ? <span class="waiting">waiting for the computer</span> : null}</div>
    </div>
  );
}

export function SpaceCard({ node, ctx }: { node: SpaceNode | PendingNode; ctx: TreeCtx }) {
  const blocked = node.summary.blocked > 0;
  const body = (c: AgentNode | ReviewNode) => {
    if (c.kind === "review") return <ReviewRow key={c.key} node={c} />;
    const id = `${c.machineId}/${c.address}`;
    return (
      <AgentRow key={c.key} from="spaces" view={viewOfNode(c)} now={ctx.now} variant="tree" open={ctx.linesOpen(c.key)} onToggleLines={() => ctx.toggleLines(c.key)} flash={ctx.flash === id} />
    );
  };
  return (
    <section class={`tcard depth-${node.depth} ${node.worktree ? "wt" : ""} ${blocked ? "blocked" : ""} ${node.fresh ? "fresh" : ""} ${node.active ? "active" : ""} ${node.kind === "pending" ? "pending" : ""} ${ctx.flashKey === node.key ? "flash" : ""}`}
      data-key={node.key} data-space={node.id}>
      <SpaceHeader node={node} ctx={ctx} />
      {node.folded ? null : (
        <>
          {node.rows.map(body)}
          {node.children.map((c) => <Child key={c.key} node={c} ctx={ctx} machineId={node.machineId} />)}
        </>
      )}
    </section>
  );
}

function Child({ node, ctx, machineId }: { node: SpaceChild; ctx: TreeCtx; machineId: string }) {
  switch (node.kind) {
    case "space":
    case "pending": return <div class="nest"><SpaceCard node={node} ctx={ctx} /></div>;
    case "more": return <MoreRow node={node} machineId={machineId} />;
    case "deeper": return <DeeperRow node={node} machineId={machineId} />;
    case "creating": return <CreatingRow node={node} />;
  }
}

export function GroupHeader({ node, machineId, on, ctx }: { node: GroupNode; machineId: string; on?: string | null; ctx: TreeCtx }) {
  const press = longPress(() => openGroupSheet({ machineId, groupId: node.id ?? "" }));
  const fold = () => { if (!node.ungrouped) ctx.toggleFold(node.key); };
  return (
    <div class={`ghead ${ctx.flashKey === node.key ? "flash" : ""}`} data-key={node.key} role="button" tabIndex={0} aria-expanded={node.ungrouped ? undefined : !node.folded}
      onClick={() => { if (!press.consumed()) fold(); }} onKeyDown={(e) => { if (e.key === "Enter") fold(); }}
      onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
      {node.ungrouped ? null : <span class={`gchev ${node.folded ? "" : "open"}`}>{Icon.chevron()}</span>}
      <span class="gname">{node.name}</span>
      {node.phone ? <span class="phone-mark" title="A group on this phone only" aria-label="phone only">{Icon.phone()}</span> : null}
      {node.empty ? <span class="gnote">empty</span> : null}
      {node.folded ? <span class="gnote">{plural(node.summary.spaces, "space", "spaces")}</span> : null}
      <span class="grow" />
      {node.folded ? <StatusCounts counts={node.summary.counts} /> : null}
      <button class="plus-btn" aria-label={`New space in ${node.name}`} disabled={!ctx.writable(machineId)} onPointerDown={stop}
        onClick={(e) => { e.stopPropagation(); navigate({ name: "new-space", machineId, ...(on ? { on } : {}), ...(node.id ? { group: node.id } : {}) }); }}>{Icon.plus()}</button>
    </div>
  );
}
