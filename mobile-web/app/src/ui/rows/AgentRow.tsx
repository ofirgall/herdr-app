/**
 * One agent, as the Inbox and the Spaces tree both draw it (ux-spec 3.3): status mark, name, line 2,
 * review count, PR tokens, subagent and shell chips, the question of a blocked agent. Tap opens the
 * terminal; long-press and `⋯` open the agent sheet.
 */
import { rowTiming } from "@herdr/agent-model/timing.js";
import { useContext, useMemo, useRef, useState } from "preact/hooks";
import type { AgentRow as InboxRow, Group } from "../../core";
import { rowMachine } from "../../core";
import type { AgentNode, PrInfo, Review } from "../../model/tree-types";
import { Icon, StatusMark } from "../components";
import { ago } from "../format";
import { longPress } from "../hooks";
import { useAgentLinks, asksOf } from "../open-agent";
import { answerAsk } from "../ask-answer";
import type { AskFact } from "../../host/api";
import { conversationHref } from "../route";
import { usePrivacy } from "../use-host";
import { ServicesContext } from "../services";
import { openAgentSheet, sendInput, type AgentSheetIds } from "../sheets/AgentSheet";
import { useSwipe, type SwipeDir } from "../swipe";
import { QUICK_REPLIES } from "../keys";
import { toast } from "../toasts";
import { usePins } from "../use-pins";
import "../styles/swipe.css";
import { activity, activityKey, running, visibleLines, type ActivityLine } from "./activity";
import { LinkTokens, PrTokens, stop } from "./Tokens";

export interface AgentView {
  machineId: string;
  address: string;
  name: string;
  group: Group;
  /** The status word as reported (`blocked`, `working`, ...). */
  word: string;
  since?: number;
  /** Line 2, before the status: what it is doing (tree) or its place, program and machine (inbox). */
  detail: string;
  /** The question of a needs-you agent: status message, else terminal title. */
  question?: string;
  review?: Review;
  pr?: PrInfo;
  links?: Record<string, string>;
  pinned: boolean;
  focused?: boolean;
  subagents?: number;
  shells?: number;
}

const STATUS_OF = { "needs-you": "blocked", working: "working", done: "done", idle: "idle" } as const;
const GROUP_OF: Record<string, Group> = { blocked: "needs-you", working: "working", done: "done", idle: "idle" };

const statusMessage = (rec: { status?: any }): string => {
  const m = rec.status?.message;
  return typeof m === "string" ? m.trim() : "";
};

/** A tree agent as a row; `rec` is its terminal when the question should come from it. */
export function viewOfNode(n: AgentNode, question?: string): AgentView {
  const group = GROUP_OF[n.status] ?? "idle";
  return {
    machineId: n.machineId, address: n.address, name: n.name, group, word: n.word, ...(n.since !== undefined ? { since: n.since } : {}),
    detail: n.detail, ...(group === "needs-you" ? { question: question || n.title || undefined } : {}),
    ...(n.review ? { review: n.review } : {}), ...(n.pr ? { pr: n.pr } : {}), ...(n.links ? { links: n.links } : {}),
    pinned: n.pinned, ...(n.focused ? { focused: true } : {}),
    ...(n.subagents !== undefined ? { subagents: n.subagents } : {}), ...(n.shells !== undefined ? { shells: n.shells } : {}),
  };
}

/**
 * An inbox row. With the tree's node for the same terminal the name, review, PR and counts come from
 * it; without one (an agent outside every space) the program names it. Line 2 is the place, program
 * and machine.
 */
export function viewOfInbox(r: InboxRow, node?: AgentNode): AgentView {
  const question = statusMessage(r.record) || r.title || undefined;
  const detail = [r.place || r.address, r.program, rowMachine(r)].filter(Boolean).join(" · ");
  return {
    machineId: r.machineId, address: r.address, name: node?.name || r.program || "agent", group: r.group, word: r.status,
    ...(r.since !== undefined ? { since: r.since } : {}), detail, ...(r.group === "needs-you" && question ? { question } : {}),
    ...(node?.review ? { review: node.review } : {}), ...(node?.pr ? { pr: node.pr } : {}), ...(node?.links ? { links: node.links } : {}),
    pinned: r.pinned, ...(node?.subagents !== undefined ? { subagents: node.subagents } : {}), ...(node?.shells !== undefined ? { shells: node.shells } : {}),
  };
}

const MARK: Record<string, string> = { running: "⠶", done: "✓", failed: "✕", interrupted: "!" };

function Lines({ lines, now, view }: { lines: ActivityLine[]; now: number; view: AgentView }) {
  if (!lines.length) return null;
  const shown = lines.slice(0, 3);
  const rest = lines.length - shown.length;
  return (
    <div class="alines" role="list">
      {shown.map((l) => {
        const t = rowTiming(l.state, l.startedMs ?? null, l.endedMs ?? null, now);
        return (
          <div key={l.id} class={`aline ${l.kind} ${l.state}`} role="listitem">
            {l.kind === "shell" ? <span class="kindmark">{l.monitor ? "~" : "$"}</span> : <span class={`smark ${l.state}`} aria-label={l.state}>{MARK[l.state] ?? "·"}</span>}
            <span class="desc">{l.description}</span>
            {l.kind === "subagent" && l.agentKind && l.agentKind !== "general-purpose" ? <span class="pill">{l.agentKind}</span> : null}
            {l.kind === "shell" ? <span class={`smark ${l.state}`} aria-label={l.state}>{MARK[l.state] ?? "·"}</span> : null}
            {t ? <span class="timing">{t}</span> : null}
          </div>
        );
      })}
      {rest > 0 ? (
        <button class="amore" onClick={() => openAgentSheet({ machineId: view.machineId, address: view.address, from: "spaces" })}>+{rest} more</button>
      ) : null}
    </div>
  );
}

export interface AgentRowProps {
  view: AgentView;
  now: number;
  /** Where the row is drawn: the tree's chips unfold lines; the Inbox's are plain counts. */
  variant: "tree" | "inbox";
  /** Its subagent and shell lines are unfolded. */
  open?: boolean;
  onToggleLines?: () => void;
  /** Flash once ("Show in Spaces"). */
  flash?: boolean;
  /** Where the agent sheet says it was opened from; the variant names it when absent. */
  from?: AgentSheetIds["from"];
}

export function AgentRow({ view, now, variant, open = false, onToggleLines, flash, from }: AgentRowProps) {
  const links = useAgentLinks();
  const origin = from ?? (variant === "inbox" ? "inbox" : "spaces");
  const sheet = () => openAgentSheet({ machineId: view.machineId, address: view.address, from: origin });
  // One press object for the row's life: a re-render mid-gesture (a document read, a status change) must not lose its timer.
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const press = useMemo(() => longPress(() => sheetRef.current()), []);
  // Inbox only: swipe left pins, right marks seen (done) or unread (idle). Needs the machine connected.
  const session = useContext(ServicesContext)?.machines.get(view.machineId);
  const connected = session?.state.status.kind === "connected";
  const inbox = variant === "inbox";
  const rightLabel = view.group === "done" ? "Seen" : view.group === "idle" ? "Unread" : "";
  const pins = usePins();
  const pinned = pins.pinned(view.machineId, view.address);
  // A pin is the conversation's, in herdr.conversations: an agent with no session has none, so no swipe.
  const canPin = pins.can(view.machineId, view.address);
  const leftLabel = pinned ? "Unpin" : "Pin";
  const swipe = useSwipe({
    can: (d) => inbox && connected && ((d === "left" && canPin) || (d === "right" && rightLabel !== "")),
    onStart: () => press.onPointerCancel(),
    fire: (d: SwipeDir) => {
      if (!session) return;
      const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), { error: true });
      if (d === "left") void pins.toggle(view.machineId, view.address).catch(fail);
      else if (view.group === "done") session.seen.markSeen(view.address);
      else if (view.group === "idle") session.seen.markUnread(view.address);
    },
  });
  const reply = (text: string) => {
    if (!session) return;
    sendInput(session, view.address, text).catch((e) => toast(e instanceof Error ? e.message : String(e), { error: true }));
  };
  // Needs-you quick replies (design D7): the open ask's own choices, an Answer button for any other open ask, y / n / continue when there is none.
  const services = useContext(ServicesContext);
  const { hideText } = usePrivacy();
  const summaryAsks = services ? asksOf(services, view.machineId, view.address) : [];
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [fallback, setFallback] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const openAsk = summaryAsks.find((a) => !fallback.has(a.id));
  const replies: { kind: "choices" | "answer"; ask: AskFact } | { kind: "sent" } | { kind: "keys" } =
    !openAsk ? { kind: "keys" }
    : done.has(openAsk.id) ? { kind: "sent" }
    // Hide agent text: the choices are the agent's words, so the row says only that something wants an answer.
    : openAsk.answerable && openAsk.choices?.length && !hideText ? { kind: "choices", ask: openAsk }
    : { kind: "answer", ask: openAsk };
  const answer = async (ask: AskFact, choice: { id: string; label: string }) => {
    if (!services || sending) return;
    setSending(true);
    const r = await answerAsk(services, view.machineId, view.address, ask, choice);
    setSending(false);
    if (r.ok) { setDone((d) => new Set(d).add(ask.id)); return; }
    toast(r.text, { error: true });
    if (r.fallback) setFallback((f) => new Set(f).add(ask.id));
  };
  const all = activity.value.get(activityKey(view.machineId, view.address));
  const lines = visibleLines(all, now);
  const subs = view.subagents ?? running(lines, "subagent");
  const shells = view.shells ?? running(lines, "shell");
  const age = ago(view.since, now);
  const status = STATUS_OF[view.group];
  const go = () => links.open(view.machineId, view.address);
  const chip = (kind: "subagent" | "shell", n: number) => {
    if (n <= 0) return null;
    const body = <>{kind === "subagent" ? Icon.robot() : <span class="dollar">$</span>}{n}</>;
    const label = `${n} ${kind === "subagent" ? "subagents" : "shells"} running`;
    return variant === "tree" ? (
      <button class={`chipx ${kind}`} aria-label={label} aria-expanded={open} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); onToggleLines?.(); }}>{body}</button>
    ) : (
      <span class={`chipx ${kind}`} aria-label={label}>{body}</span>
    );
  };
  return (
    <div class={`arow-wrap ${variant}`}>
      {inbox ? (
        <div class="swipe-under" aria-hidden="true">
          <span class={`swipe-hint right ${rightLabel ? "" : "off"}`}>{rightLabel === "Seen" ? "Mark seen" : rightLabel === "Unread" ? "Mark unread" : ""}</span>
          <span class={`swipe-hint left ${canPin ? "" : "off"}`}>{canPin ? leftLabel : ""}</span>
        </div>
      ) : null}
      <div
        style={swipe.dx ? { transform: `translateX(${swipe.dx}px)` } : undefined}
        class={`arow ${view.group} ${status} ${view.focused ? "focused" : ""} ${flash ? "flash" : ""}`}
        role="link"
        tabIndex={0}
        data-address={view.address}
        data-agent-key={`${view.machineId}/${view.address}`}
        onClick={() => { const swiped = inbox && swipe.handlers.consumed(); if (!press.consumed() && !swiped) go(); }}
        onKeyDown={(e) => { if (e.key === "Enter") go(); }}
        onPointerDown={(e) => { press.onPointerDown(); if (inbox) swipe.handlers.onPointerDown(e); }}
        onPointerMove={inbox ? swipe.handlers.onPointerMove : undefined}
        onPointerUp={(e) => { press.onPointerUp(); if (inbox) swipe.handlers.onPointerUp(e); }}
        onPointerLeave={press.onPointerLeave}
        onPointerCancel={(e) => { press.onPointerCancel(); if (inbox) swipe.handlers.onPointerCancel(e); }}
        onContextMenu={press.onContextMenu}
      >
        <StatusMark group={view.group} seed={view.address} />
        <div class="body">
          <div class="line1">
            <span class="name">{view.name}</span>
            {pinned ? Icon.pin(true) : null}
          </div>
          <div class="line2">
            {view.detail ? <span class="detail">{view.detail}</span> : null}
            {view.detail ? " · " : ""}
            <span class="age">{view.group === "working" ? age : `${view.word} ${age}`.trim()}</span>
          </div>
          {view.question ? <div class="line3">{view.question}</div> : null}
        </div>
        <div class="side">
          {view.review ? (
            <span class={`review ${view.review.left === 0 ? "ok" : ""}`} aria-label={view.review.left === 0 ? "review complete" : `${view.review.left} of ${view.review.total} files left`}>
              {view.review.left === 0 ? Icon.check() : `${view.review.left}/${view.review.total}`}
            </span>
          ) : null}
          {view.pr ? <PrTokens pr={view.pr} machineId={view.machineId} /> : null}
          <LinkTokens links={view.links} />
          {chip("subagent", subs)}
          {chip("shell", shells)}
        </div>
        <button class="more" aria-label={`Actions for ${view.name}`} onPointerDown={stop}
          onClick={(e) => { e.stopPropagation(); sheet(); }}>
          {Icon.more()}
        </button>
      </div>
      {inbox && view.group === "needs-you" ? (
        <div class="qreplies" role="group" aria-label={`Reply to ${view.name}`}>
          {replies.kind === "choices" ? replies.ask.choices!.map((c) => (
            <button key={c.id} class="qreply" disabled={!connected || sending} onClick={() => void answer(replies.ask, c)}>{c.label}</button>
          )) : replies.kind === "sent" ? (
            <span class="qreply sent" role="status">Sent</span>
          ) : replies.kind === "answer" ? (
            <a class="qreply" href={conversationHref(view.machineId, view.address, replies.ask.id)}>Answer</a>
          ) : QUICK_REPLIES.map((q) => (
            <button key={q} class="qreply" disabled={!connected} onClick={() => reply(q)}>{q}</button>
          ))}
        </div>
      ) : null}
      {variant === "tree" && open ? <Lines lines={lines} now={now} view={view} /> : null}
    </div>
  );
}
