/**
 * The agent sheet (ux-spec 4.1). Every field of the desktop's agent hover card: title, last prompt,
 * recap, last turn, fork lineage, status and age, model and context, branch and folder, plus where it
 * is, its PR, review, activity, links and watching. The transcript blocks come from `HostApi.peek`
 * (Claude chats on the paired computer); without it the sheet is the reduced variant with the reason.
 * "Hide agent text" blanks every transcript-derived text. Layout actions (rename, move, send back) are
 * not offered: no host lists them.
 */
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { linkLabel } from "@herdr/agent-model/lineage.js";
import { agentLinks } from "@herdr/agent-model/links.js";
import { isWatched } from "@herdr/agent-model/notify.js";
import { prsByBranch } from "@herdr/agent-model/pull-requests.js";
import { reviewProgress } from "@herdr/agent-model/status.js";
import { formatAgo, rowTiming } from "@herdr/agent-model/timing.js";
import { agentRows, locate, originOf, programOf, type AgentRow, type MachineSession, type TerminalRecord } from "../../core";
import type { Peek } from "../../host/api";
import { agentKey } from "../../host/data";
import { findPr, rowGlyphs } from "../../model/prs";
import { Copyable, Icon, Sheet, StatusMark } from "../components";
import { agentBranch } from "../git";
import { useNow, useSubscription } from "../hooks";
import { activity, activityKey, visibleLines, type ActivityLine } from "../rows/activity";
import { AGENT_TEXT_NEEDS_HOST, useFeature, useHostData, usePrivacy } from "../use-host";
import { openForkSheet, useForkOffer } from "./ForkSheet";
import { openResumeSheet } from "./ResumeSheet";
import { QUICK_REPLIES } from "../keys";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";
import { openAgent } from "../open-agent";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { usePins } from "../use-pins";
import { Glyph, openPrSheet } from "./PrSheet";

export interface AgentSheetIds {
  machineId: string;
  address: string;
  /** Where the sheet was opened: "Show in Spaces" is offered from the Inbox and Search. */
  from?: "inbox" | "search" | "spaces" | "space" | "terminal";
}

/**
 * Types `text` into a terminal and submits it (`terminal.send`: pasted, then Enter). The agent being
 * answered is waiting on the person, so it is sent even though the program is blocked.
 */
export async function sendInput(session: MachineSession, address: string, text: string): Promise<void> {
  const core = session.connectedCore;
  if (!core) throw new Error("not connected");
  await core.call("terminal.send", { terminal: address, text, force: true });
}

const home = (p: string) => p.replace(/^\/(?:home|Users)\/[^/]+/, "~");

/** The raw fields of a terminal record as key/value rows (labels as `labels.<name>`). */
export function recordFields(t: TerminalRecord): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(t)) {
    if (k === "labels" && v && typeof v === "object") { for (const [l, x] of Object.entries(v as Record<string, string>)) out.push([`labels.${l}`, String(x)]); continue; }
    if (v === undefined || v === null) continue;
    out.push([k, typeof v === "object" ? JSON.stringify(v) : String(v)]);
  }
  return out;
}

// ----------------------------------------------------------------------------- peek

interface PeekEntry { turn: number; fact: unknown; peek: Peek }
const peeks = new Map<string, PeekEntry>();
/** Forgets what peeks were read (tests). */
export function clearPeekCache(): void { peeks.clear(); }

/** Last turn stays open once opened, per agent (design: ux-spec 4.1 block 4). */
const openTurns = new Set<string>();

const UNREADABLE: Peek = { available: false, reason: "unreadable" };

/** Where the host knows a terminal: its machine as the host names it. Null: not on the paired computer. */
export function hostTarget(session: { config: { name: string; source?: string } }, address: string, data: ReturnType<typeof useHostData>): { machine: string; address: string } | null {
  if (!data || originOf(address)) return null;
  const name = session.config.name;
  const known = session.config.source === "host" || data.machine.value === name || name in data.machineTools.value || agentKey(name, address) in data.agents.value;
  return known ? { machine: name, address } : null;
}

/**
 * The agent's transcript facts from the host: fetched when the sheet opens, kept per address and turn,
 * read again when the host reports a new summary of that agent (an `agent` event) or the turn moves.
 */
function usePeek(machineId: string, target: { machine: string; address: string } | null, turn: number, fact: unknown, enabled: boolean): { peek?: Peek; loading: boolean } {
  const { host } = useServices();
  const [, bump] = useState(0);
  const [loading, setLoading] = useState(false);
  const key = target ? `${machineId}|${agentKey(target.machine, target.address)}` : "";
  useEffect(() => {
    if (!enabled || !target) return undefined;
    const c = peeks.get(key);
    if (c && c.turn === turn && c.fact === fact) return undefined;
    const token = host.pairing.get()?.token;
    if (!token) return undefined;
    let live = true;
    setLoading(true);
    void host.api.peek(token, target.machine, target.address).then((r) => {
      if (!live) return;
      setLoading(false);
      peeks.set(key, { turn, fact, peek: r.ok ? r.data : UNREADABLE });
      bump((n) => n + 1);
    }, () => { if (live) { setLoading(false); peeks.set(key, { turn, fact, peek: UNREADABLE }); bump((n) => n + 1); } });
    return () => { live = false; };
  }, [key, turn, fact, enabled]);
  return { ...(key && enabled ? { peek: peeks.get(key)?.peek } : {}), loading };
}

const reasonOf = (r: string): string => r === "remote" ? "Agent text isn't read for terminals on other machines."
  : r === "no-transcript" ? "This chat has no transcript to read yet."
  : "The transcript couldn't be read.";

// ----------------------------------------------------------------------------- watching

const watchOverride = signal<Record<string, boolean>>({});
/** Forgets optimistic watch answers (tests). */
export function clearWatchOverrides(): void { watchOverride.value = {}; }

export interface Watching {
  /** The host serves watch and this terminal is on the paired computer. */
  can: boolean;
  watching: boolean;
  toggle(): Promise<void>;
}

/** Watching a command (design D3): asks the host, which sets `herdr.watch`; the bell follows `watches` and the label. */
export function useWatching(machineId: string, address: string): Watching {
  const { machines, host } = useServices();
  useSubscription(machines);
  const data = useHostData();
  const feat = useFeature("actions.watch");
  const session = machines.get(machineId);
  const target = session ? hostTarget(session, address, data) : null;
  const key = target ? agentKey(target.machine, target.address) : `${machineId}/${address}`;
  const labels = session?.state.terminals.find((t) => t.address === address)?.labels;
  const facts = isWatched(labels) || !!data?.watches.value.includes(key);
  const over = watchOverride.value[key];
  useEffect(() => {
    if (over !== undefined && over === facts) { const { [key]: _, ...rest } = watchOverride.value; watchOverride.value = rest; }
  }, [over, facts, key]);
  const toggle = async () => {
    const token = host.pairing.get()?.token;
    if (!target || !token) return;
    const next = !(over ?? facts);
    const r = next
      ? await host.api.watch(token, { address: target.address, machine: target.machine, requestId: newRequestId() })
      : await host.api.unwatch(token, target.machine, target.address);
    if (!r.ok) { toast(r.error || "The computer didn't answer", { error: true }); return; }
    watchOverride.value = { ...watchOverride.value, [key]: next };
    toast(next ? `Watching ${address}: you'll be told when its command finishes.` : `Stopped watching ${address}.`);
  };
  return { can: !!target && feat.available, watching: over ?? facts, toggle };
}

function newRequestId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return c?.randomUUID ? c.randomUUID() : `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// ----------------------------------------------------------------------------- blocks

function Clamp({ text, lines, cls }: { text: string; lines: number; cls: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div class={`as-clamp ${cls} ${open ? "open" : ""}`} role="button" tabIndex={0} aria-expanded={open} onClick={() => setOpen(!open)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(!open); } }}>
      <span class="as-clamp-text" style={open ? undefined : { "-webkit-line-clamp": String(lines) }}>{text}</span>
    </div>
  );
}

function LastReply({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 8;
  return (
    <div class="as-reply">
      <div class={`as-reply-text ${open ? "open" : ""}`}>{text}</div>
      {long ? <button class="link-btn" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button> : null}
    </div>
  );
}

interface LinkProps { link: { id: string; label: string; terminal: string | null }; hide: boolean; onTap(): void }
function LineageLink({ link, hide, onTap }: LinkProps) {
  const label = hide ? link.id.slice(0, 8) : link.label || linkLabel(link.id, null);
  return (
    <button class="as-fork" onClick={onTap}>
      <span class={`as-dot ${link.terminal ? "on" : ""}`} aria-label={link.terminal ? "running" : "not running"} />
      <span class="as-fork-label">{label}</span>
    </button>
  );
}

const ACTIVITY_CAP = 10;
/** Levels drawn indented; deeper subagents fold into a count under their last drawn ancestor. */
export const TREE_LEVELS = 6;

export interface TreeRow { line: ActivityLine; depth: number; /** Descendants folded below this row (deeper than TREE_LEVELS). */ folded: number }

/**
 * Orders lines as a tree: a subagent follows its parent (`parentOf`: subagent id -> parent id),
 * indented by depth. A line whose parent is not among `lines` (gone, or hidden) is top-level; shells
 * and parentless lines keep their order. Subagents deeper than TREE_LEVELS fold into `folded`.
 */
export function activityTree(lines: readonly ActivityLine[], parentOf: ReadonlyMap<string, string>): TreeRow[] {
  const ids = new Set(lines.map((l) => l.id));
  const kids = new Map<string, ActivityLine[]>();
  const roots: ActivityLine[] = [];
  for (const l of lines) {
    const p = l.kind === "subagent" ? parentOf.get(l.id) : undefined;
    if (p && p !== l.id && ids.has(p)) kids.set(p, [...(kids.get(p) ?? []), l]);
    else roots.push(l);
  }
  const out: TreeRow[] = [];
  const seen = new Set<string>();
  const fold = (id: string): number => (kids.get(id) ?? []).reduce((n, k) => { if (seen.has(k.id)) return n; seen.add(k.id); return n + 1 + fold(k.id); }, 0);
  const walk = (l: ActivityLine, depth: number): void => {
    if (seen.has(l.id)) return;
    seen.add(l.id);
    if (depth === TREE_LEVELS - 1) { out.push({ line: l, depth, folded: fold(l.id) }); return; }
    out.push({ line: l, depth, folded: 0 });
    for (const k of kids.get(l.id) ?? []) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  for (const l of lines) walk(l, 0); // a parent cycle has no root: still shown
  return out;
}

function Activity({ lines, now, parentOf }: { lines: readonly ActivityLine[]; now: number; parentOf: ReadonlyMap<string, string> }) {
  const [tab, setTab] = useState<"current" | "history">("current");
  const [all, setAll] = useState(false);
  const [full, setFull] = useState<Record<string, true>>({});
  const runSub = lines.filter((l) => l.kind === "subagent" && l.state === "running").length;
  const runSh = lines.filter((l) => l.kind === "shell" && l.state === "running").length;
  const shown = tab === "current" ? visibleLines(lines, now) : lines.filter((l) => l.state !== "running");
  const tree = activityTree(shown, parentOf);
  const list = all ? tree : tree.slice(0, ACTIVITY_CAP);
  return (
    <div class="as-activity">
      <div class="as-act-head">
        <span>{runSub} subagent{runSub === 1 ? "" : "s"} · {runSh} shell{runSh === 1 ? "" : "s"} running</span>
        <span class="as-seg" role="tablist">
          <button role="tab" aria-selected={tab === "current"} class={tab === "current" ? "on" : ""} onClick={() => setTab("current")}>Current</button>
          <button role="tab" aria-selected={tab === "history"} class={tab === "history" ? "on" : ""} onClick={() => setTab("history")}>History</button>
        </span>
      </div>
      {list.map(({ line: l, depth, folded }) => {
        const t = rowTiming(l.state, l.startedMs ?? null, l.endedMs ?? null, now);
        return (
          <button key={l.id} class={`as-act ${l.kind}`} data-depth={depth} style={depth ? { "padding-left": `${depth * 14}px` } : undefined} onClick={() => l.kind === "shell" && setFull({ ...full, [l.id]: true })}>
            <span class="as-act-mark">{l.kind === "shell" ? (l.monitor ? "~" : "$") : "◇"}</span>
            {l.agentKind ? <span class="as-act-kind">{l.agentKind}</span> : null}
            <span class={`as-act-text ${full[l.id] ? "open" : ""}`}>{l.description}</span>
            <span class="as-act-state">{l.state === "running" ? "" : `${l.state} `}{t ?? ""}{folded ? ` · +${folded} deeper` : ""}</span>
          </button>
        );
      })}
      {!shown.length ? <div class="muted as-act-empty">{tab === "current" ? "Nothing running." : "Nothing finished yet."}</div> : null}
      {tree.length > ACTIVITY_CAP ? <button class="link-btn" onClick={() => setAll(!all)}>{all ? "show fewer" : `+${tree.length - ACTIVITY_CAP} more`}</button> : null}
    </div>
  );
}

export function AgentSheet({ machineId, address, from }: AgentSheetIds) {
  const services = useServices();
  const { machines, clipboard } = services;
  useSubscription(machines);
  const now = useNow();
  const data = useHostData();
  const { hideText } = usePrivacy();
  const peekFeature = useFeature("peek");
  const pins = usePins();
  const pinnedNow = pins.pinned(machineId, address);
  const forkOffer = useForkOffer(machineId, address);
  const watch = useWatching(machineId, address);
  const turnKey = `${machineId}/${address}`;
  const [turnOpen, setTurnOpen] = useState(() => openTurns.has(turnKey));
  const session = machines.get(machineId);
  const [step, setStep] = useState<"main" | "more" | "details" | "close">("main");
  const st = session?.state;
  const record = st?.terminals.find((t) => t.address === address);
  const row0: AgentRow | undefined = session && st && record
    ? st.rows.find((r) => r.address === address) ?? agentRows({ id: session.config.id, name: session.config.name }, [record], { layout: st.layout })[0]
    : undefined;
  const target = session ? hostTarget(session, address, data) : null;
  const isClaude = (row0?.program || (record ? programOf(record) : "")) === "claude";
  const summary = target ? data?.agents.value[agentKey(target.machine, target.address)] : undefined;
  const wantPeek = !!record && !!row0 && isClaude && peekFeature.available;
  const { peek: got, loading } = usePeek(machineId, target, row0?.turn ?? 0, summary, wantPeek);
  const peek = got && got.available ? got : undefined;

  if (!session || !st || !record) {
    return (
      <Sheet label="Agent" onClose={closeSheet}>
        <h2>{address}</h2>
        <p class="muted">This terminal is gone.</p>
      </Sheet>
    );
  }
  const row = row0;
  const where = locate(st.layout, address);
  const connected = st.status.kind === "connected";
  const program = row?.program || programOf(record) || "terminal";
  const place = where?.space.name || row?.place || "";
  const name = place ? `${program} · ${place}` : program;
  const labels = record.labels ?? {};
  const branch = (peek?.branch || summary?.branch || "") || agentBranch(address) || "";
  const cwd = peek?.cwd || summary?.folder || row?.cwd || record.foreground?.cwd || record.cwd || "";
  const pr = branch ? prsByBranch(st.prs).get(branch) : undefined;
  const prFound = pr ? findPr(st.prs, pr.number) : null;
  const review = reviewProgress(labels) as { left: number; total: number } | null;
  const links = Object.entries(agentLinks(labels) as Record<string, string>);
  const group = row?.group;
  const since = row?.since;
  const lines = activity.value.get(activityKey(machineId, address));
  const act = (f: () => unknown, done?: string) => async () => {
    try { await f(); if (done) toast(done); closeSheet(); } catch (e) { toast(e instanceof Error ? e.message : String(e), { error: true }); }
  };
  const copy = (text: string) => () => { void clipboard.writeText(text).then(() => toast("Copied")); closeSheet(); };

  if (step === "close") {
    return (
      <Sheet label="Close pane" onClose={closeSheet}>
        <h2>Close {name}?</h2>
        <p class="muted">Its program is stopped.</p>
        <button class="btn danger block" disabled={!connected} onClick={act(async () => { await session.call("terminal.kill", { terminal: address }); closeAllSheets(); })}>Close pane</button>
        <button class="btn block" onClick={() => setStep("more")}>Cancel</button>
      </Sheet>
    );
  }

  if (step === "details") {
    const fields = recordFields(record);
    return (
      <Sheet label="Details" onClose={closeSheet}>
        <h2>Details</h2>
        <dl class="as-details">
          {fields.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <button class="btn block" onClick={copy(fields.map(([k, v]) => `${k}: ${v}`).join("\n"))}>Copy all</button>
        <button class="btn block" onClick={() => setStep("more")}>Back</button>
      </Sheet>
    );
  }

  // The transcript blocks: title, prompt, recap, last turn (blanked by Hide agent text).
  const title = !hideText && peek?.title ? peek.title : name;
  const reply = peek?.reply ?? "";
  const recapShows = !!peek?.recap && (!reply || (peek.recapAt ?? 0) > (peek.replyAt ?? 0));
  const reason = !isClaude ? "Agent text is only read for Claude chats on your computer."
    : !peekFeature.available ? (peekFeature.reason || AGENT_TEXT_NEEDS_HOST)
    : !target ? reasonOf("remote")
    : got && !got.available ? reasonOf(got.reason)
    : "";
  const model = [peek?.modelName ?? summary?.modelName, peek?.contextText ?? summary?.contextText].filter(Boolean).join(" · ");
  const nForks = peek?.forks?.length ?? 0;
  const tapLink = (l: { id: string; label: string; terminal: string | null }) => () => {
    if (l.terminal) { closeAllSheets(); openAgent(services, machineId, l.terminal); return; }
    openResumeSheet({ machine: target?.machine ?? session.config.name, id: l.id, confirm: true });
  };
  const lastReply = reply;

  const sendReply = (text: string) => act(async () => { await sendInput(session, address, text); });
  return (
    <Sheet label="Agent" onClose={closeSheet}>
      <h2 class="as-title">{row ? <StatusMark group={row.group} seed={address} /> : <StatusMark group="plain" />}<span class="as-title-text">{title}</span></h2>
      {reason ? <p class="as-why muted">{reason}</p> : null}
      {peek && !hideText && peek.prompt ? <Clamp text={peek.prompt} lines={4} cls="as-prompt" /> : null}
      {peek && !hideText && recapShows ? <div class="as-recap"><span class="as-recap-ico" aria-hidden="true">↺</span>{peek.recap}</div> : null}
      {peek && !hideText && reply ? (recapShows ? (
        <div class="as-turn">
          <button class="as-turn-head" aria-expanded={turnOpen} onClick={() => { const n = !turnOpen; if (n) openTurns.add(turnKey); else openTurns.delete(turnKey); setTurnOpen(n); }}>Last turn <span class={`gchev ${turnOpen ? "open" : ""}`}>›</span></button>
          {turnOpen ? <LastReply text={reply} /> : null}
        </div>
      ) : <LastReply text={reply} />) : null}
      {peek?.forkedFrom ? (
        <div class="as-lineage"><span class="as-lineage-head">⑂ Forked from</span><LineageLink link={peek.forkedFrom} hide={hideText} onTap={tapLink(peek.forkedFrom)} /></div>
      ) : null}
      {nForks ? (
        <div class="as-lineage">
          <span class="as-lineage-head">⑂ {nForks + (peek?.more ?? 0)} fork{nForks + (peek?.more ?? 0) === 1 ? "" : "s"}</span>
          {peek!.forks!.slice(0, 8).map((l) => <LineageLink key={l.id} link={l} hide={hideText} onTap={tapLink(l)} />)}
          {peek?.more ? <span class="muted as-more-forks">+{peek.more} more</span> : null}
        </div>
      ) : null}
      {wantPeek && loading && !got ? <p class="as-loading muted">Reading the transcript…</p> : null}

      <div class="as-line as-status">
        {row ? <span class={`as-pill ${row.group}`}>{row.status}{since ? ` · ${formatAgo((now - since) / 1000)}` : ""}</span> : null}
        {model ? <span class="as-model muted">{model}</span> : null}
      </div>
      {branch ? <div class="as-line"><Copyable value={branch} label={branch} /></div> : null}
      {cwd ? <div class="as-line"><Copyable value={cwd} label={home(cwd)} /></div> : null}
      <div class="as-line as-where">
        <span>{[row?.origin ?? session.config.name, place, where?.tab.name].filter(Boolean).join(" · ")}</span>
        <Copyable value={address} />
      </div>
      {pr && prFound ? (
        <button class="as-pr" onClick={() => openPrSheet({ machineId, repo: prFound.slug, number: pr.number })}>
          {rowGlyphs(pr).map((g, i) => <Glyph key={i} t={g} />)}<span class="pr-id">#{pr.number}</span><span class="title">{pr.title}</span>
        </button>
      ) : null}
      {review ? <div class="as-line">{review.left} of {review.total} files left to review</div> : null}
      {lines?.length ? <Activity lines={lines} now={now} parentOf={new Map((summary?.subagents ?? []).flatMap((x) => (x.parent ? [[x.id, x.parent] as [string, string]] : [])))} /> : null}
      {links.length ? <div class="as-links">{links.map(([t, u]) => <a key={t} class="chip" href={u} target="_blank" rel="noopener noreferrer">{t}</a>)}</div> : null}
      {watch.watching ? <div class="as-line">Watching a command: you'll be notified when it finishes</div> : null}

      <div class="as-actions">
        <button class="btn primary" onClick={() => { closeAllSheets(); openAgent(services, machineId, address); }}>Open</button>
        {forkOffer ? <button class="btn" onClick={() => openForkSheet({ machineId, address })}>Fork chat</button> : null}
        {group === "needs-you" ? QUICK_REPLIES.map((q) => <button key={q} class="btn" disabled={!connected} onClick={sendReply(q)}>{q}</button>) : null}
        {row && pins.pinnable(machineId, address) ? (
          <button class="btn" disabled={!connected || !pins.can(machineId, address)} onClick={() => void pins.toggle(machineId, address)}>
            {Icon.pin(pinnedNow)}{pinnedNow ? "Unpin" : "Pin"}
          </button>
        ) : null}
        <button class="btn" aria-expanded={step === "more"} onClick={() => setStep(step === "more" ? "main" : "more")}>More</button>
      </div>
      {step === "more" ? (
        <div class="as-more">
          {row && row.turn > 0 ? (row.group === "done"
            ? <button class="menu-item" disabled={!connected} onClick={act(() => session.seen.markSeen(address))}>Mark seen</button>
            : <button class="menu-item" disabled={!connected} onClick={act(() => session.seen.markUnread(address))}>Mark unread</button>) : null}
          {(from === "inbox" || from === "search") && where ? (
            <button class="menu-item" onClick={() => { closeAllSheets(); navigate(hrefOf({ name: "space", machineId, spaceId: where.space.id })); }}>Show in Spaces</button>
          ) : null}
          {watch.can ? (
            <button class="menu-item" onClick={() => void watch.toggle().then(closeSheet)}>{watch.watching ? "Stop watching" : "Notify when its command finishes"}</button>
          ) : null}
          <button class="menu-item" onClick={copy(address)}>Copy terminal id</button>
          {peek && !hideText && lastReply ? <button class="menu-item" onClick={copy(lastReply)}>Copy last reply</button> : null}
          <button class="menu-item" onClick={() => setStep("details")}>Details</button>
          <button class="menu-item danger" disabled={!connected} onClick={() => setStep("close")}>Close pane…</button>
        </div>
      ) : null}
    </Sheet>
  );
}

export function openAgentSheet(ids: AgentSheetIds): void {
  openSheet(<AgentSheet {...ids} />);
}
