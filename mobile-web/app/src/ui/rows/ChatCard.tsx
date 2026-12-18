/**
 * A Chats card: the Spaces card's look (header band with the name and a kind tag, connectors for nesting,
 * folded cards as their header and counts) around the shared model's rows. A running row has its status
 * mark and ctrl+N number; a closed one is a hollow, dimmed mark. Tap opens the conversation sheet,
 * long-press (or the dots) the action sheet; the header taps to fold and long-presses for its menu.
 */
import type { Card, ChatRow, LessRow, MoreRow } from "@herdr/agent-model/conversations.js";
import { Icon, StatusMark } from "../components";
import { ago } from "../format";
import { longPress } from "../hooks";
import type { Group } from "../../core";
import { StatusCounts, stop } from "./Tokens";
import type { StatusCount } from "../../model/tree-types";

/** The kind tag of a card, as the design names them. */
export const KIND_TAG: Record<Card["kind"], string> = { pinned: "pins", repo: "repo", group: "mine", archived: "archived" };

const GROUP_OF: Record<string, Group> = { blocked: "needs-you", error: "needs-you", working: "working", done: "done" };
const leaf = (p: string) => p.split("/").filter(Boolean).pop() ?? p;

export interface ChatCardCtx {
  now: number;
  /** The card is drawn as its header only. */
  collapsed(card: Card): boolean;
  toggle(card: Card): void;
  open(row: ChatRow): void;
  actions(row: ChatRow): void;
  headerMenu(card: Card): void;
  newIn(card: Card): void;
  showMore(card: Card): void;
  showLess(card: Card): void;
  /** Opens Past chats limited to the card (cards with a `scope`). */
  search(card: Card): void;
}

function Row({ row, ctx }: { row: ChatRow; ctx: ChatCardCtx }) {
  const press = longPress(() => ctx.actions(row));
  const group = GROUP_OF[row.status ?? ""] ?? "idle";
  const age = ago(row.at, ctx.now);
  const unkeyed = row.key.startsWith("terminal:");
  const title = unkeyed && row.title === row.key ? [row.agent, row.folder ? leaf(row.folder) : row.key.slice(9)].filter(Boolean).join(" · ") : row.title;
  const detail = [row.agent, row.folder ? leaf(row.folder) : "", row.running ? (row.status && row.status !== "idle" ? row.status : "") : age ? `${age} ago` : ""].filter(Boolean).join(" · ");
  return (
    <div class={`crow depth-${Math.min(row.depth, 3)} ${row.running ? "running" : "closed"} ${row.offline ? "offline" : ""} ${group === "needs-you" ? "blocked" : ""}`}
      style={{ "--d": Math.min(row.depth, 3) }} data-key={row.key} data-machine={row.machine} data-testid="chat-row" role="button" tabIndex={0}
      onClick={() => { if (!press.consumed()) ctx.open(row); }} onKeyDown={(e) => { if (e.key === "Enter") ctx.open(row); }}
      onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
      {row.running ? <StatusMark group={group} seed={row.key} /> : <span class="mark closed" role="img" aria-label="closed" />}
      <div class="body">
        <div class="line1">
          <span class="name">{title}</span>
          {row.pinned !== null ? Icon.pin(true) : null}
          {row.forkOf ? <span class="fork" title="forked" aria-label="forked">⑂</span> : null}
        </div>
        <div class="line2">{detail}{row.offline ? " · offline" : ""}</div>
      </div>
      {row.number !== null ? <span class="num" aria-label={`number ${row.number}`}>{row.number}</span> : null}
      <button class="more" aria-label={`Actions for ${title}`} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); ctx.actions(row); }}>{Icon.more()}</button>
    </div>
  );
}

function MoreButton({ row, card, ctx }: { row: MoreRow; card: Card; ctx: ChatCardCtx }) {
  return (
    <button class="more-row" data-testid="show-more" onClick={() => ctx.showMore(card)}>
      <span class="mtext">Show {Math.min(row.hidden, 10)} more{row.hidden > 10 ? ` (${row.hidden} older)` : ""}</span>
    </button>
  );
}

function LessButton({ card, ctx }: { row: LessRow; card: Card; ctx: ChatCardCtx }) {
  return (
    <button class="more-row" data-testid="show-less" onClick={() => ctx.showLess(card)}>
      <span class="mtext">Show less</span>
    </button>
  );
}

const counts = (card: Card): StatusCount[] => card.counts.status.map((s: { status: string; count: number }) => ({ status: (s.status === "error" ? "blocked" : s.status) as StatusCount["status"], count: s.count }));

export function ChatCard({ card, ctx }: { card: Card; ctx: ChatCardCtx }) {
  const collapsed = ctx.collapsed(card);
  const press = longPress(() => ctx.headerMenu(card));
  const { running, closed } = card.counts;
  const blocked = card.counts.status.some((s: { status: string }) => s.status === "blocked" || s.status === "error");
  const sub = card.sub ? card.sub.replace(/^\/(?:Users|home)\/[^/]+/, "~") : "";
  const facts = `${running ? `${running} running` : ""}${running && closed ? " · " : ""}${closed ? `${closed} closed` : ""}`;
  return (
    <section class={`tcard ccard kind-${card.kind} ${card.offline ? "offline" : ""} ${blocked && collapsed ? "blocked" : ""}`} data-key={card.id} data-kind={card.kind} data-testid="chat-card">
      <div class="thead" role="button" tabIndex={0} aria-expanded={!collapsed} data-testid="card-head"
        onClick={() => { if (!press.consumed()) ctx.toggle(card); }} onKeyDown={(e) => { if (e.key === "Enter") ctx.toggle(card); }}
        onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
        <div class="l1">
          <span class="sname">{card.title}</span>
          <span class={`ktag ${card.offline ? "offline" : card.kind}`}>{card.offline ? "offline" : KIND_TAG[card.kind]}</span>
          <span class="grow" />
          {collapsed ? <StatusCounts counts={counts(card)} /> : null}
          {card.scope && !card.offline ? (
            <button class="plus-btn" data-testid="card-search" aria-label={`Search chats in ${card.title}`} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); ctx.search(card); }}>{Icon.search()}</button>
          ) : null}
          {card.kind === "repo" && !card.offline ? (
            <button class="plus-btn" aria-label={`New chat in ${card.title}`} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); ctx.newIn(card); }}>{Icon.plus()}</button>
          ) : null}
          <span class={`fold-btn ${collapsed ? "" : "open"}`} aria-hidden="true">{Icon.chevron()}</span>
        </div>
        <div class="l2"><span class="folder">{[sub, facts].filter(Boolean).join(" · ") || "empty"}</span></div>
      </div>
      {collapsed ? null : (
        <div class="crows">
          {card.rows.map((r: ChatRow | MoreRow | LessRow) => (r.kind === "more" ? <MoreButton key={r.id} row={r} card={card} ctx={ctx} /> : r.kind === "less" ? <LessButton key={r.id} row={r} card={card} ctx={ctx} /> : <Row key={r.id} row={r} ctx={ctx} />))}
        </div>
      )}
    </section>
  );
}
