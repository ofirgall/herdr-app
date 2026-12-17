/**
 * The agent sheet (ux-spec 4.1), reduced variant: no transcript, activity or lineage blocks yet (they
 * need the host). It shows title, status, branch, folder, where, its PR, review progress, links and
 * watching, and the actions the core can do alone. Layout actions (rename, move, send back) and watch
 * need the host and are not offered until a host lists them.
 */
import { useState } from "preact/hooks";
import { agentLinks } from "@herdr/agent-model/links.js";
import { isWatched } from "@herdr/agent-model/notify.js";
import { prsByBranch } from "@herdr/agent-model/pull-requests.js";
import { reviewProgress } from "@herdr/agent-model/status.js";
import { formatAgo } from "@herdr/agent-model/timing.js";
import { agentRows, locate, programOf, type AgentRow, type MachineSession, type TerminalRecord } from "../../core";
import { findPr, rowGlyphs } from "../../model/prs";
import { Copyable, Icon, Sheet, StatusMark } from "../components";
import { agentBranch } from "../git";
import { useNow, useSubscription } from "../hooks";
import { QUICK_REPLIES, quickReplyBytes } from "../keys";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { Glyph, openPrSheet } from "./PrSheet";

export interface AgentSheetIds {
  machineId: string;
  address: string;
  /** Where the sheet was opened: "Show in Spaces" is offered from the Inbox and Search. */
  from?: "inbox" | "search" | "spaces" | "space" | "terminal";
}

const enc = new TextEncoder();

/** Types `text` into a terminal through a short attach (the core has no input call without one). */
export async function sendInput(session: MachineSession, address: string, text: string): Promise<void> {
  const core = session.connectedCore;
  if (!core) throw new Error("not connected");
  const rec = session.state.terminals.find((t) => t.address === address);
  let channel: number | undefined;
  const attached = await core.attach(address, { cols: rec?.cols || 80, rows: rec?.rows || 24 }, (item) => {
    if (item.kind === "data" && channel !== undefined) core.credit(channel, item.bytes.length);
  });
  channel = attached.channel;
  core.input(channel, enc.encode(text));
  core.detach(channel);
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

export function AgentSheet({ machineId, address, from }: AgentSheetIds) {
  const { machines, clipboard } = useServices();
  useSubscription(machines);
  const now = useNow();
  const session = machines.get(machineId);
  const [step, setStep] = useState<"main" | "more" | "details" | "close">("main");
  const st = session?.state;
  const record = st?.terminals.find((t) => t.address === address);
  if (!session || !st || !record) {
    return (
      <Sheet label="Agent" onClose={closeSheet}>
        <h2>{address}</h2>
        <p class="muted">This terminal is gone.</p>
      </Sheet>
    );
  }
  const row: AgentRow | undefined = st.rows.find((r) => r.address === address)
    ?? agentRows({ id: session.config.id, name: session.config.name }, [record], { layout: st.layout })[0];
  const where = locate(st.layout, address);
  const connected = st.status.kind === "connected";
  const program = row?.program || programOf(record) || "terminal";
  const place = where?.space.name || row?.place || "";
  const name = place ? `${program} · ${place}` : program;
  const labels = record.labels ?? {};
  const cwd = row?.cwd || record.foreground?.cwd || record.cwd || "";
  const branch = agentBranch(address);
  const pr = branch ? prsByBranch(st.prs).get(branch) : undefined;
  const prFound = pr ? findPr(st.prs, pr.number) : null;
  const review = reviewProgress(labels) as { left: number; total: number } | null;
  const links = Object.entries(agentLinks(labels) as Record<string, string>);
  const group = row?.group;
  const since = row?.since;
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

  const reply = (text: string) => act(async () => { await sendInput(session, address, quickReplyBytes(text)); });
  return (
    <Sheet label="Agent" onClose={closeSheet}>
      <h2 class="as-title">{row ? <StatusMark group={row.group} seed={address} /> : <StatusMark group="plain" />}<span>{name}</span></h2>
      <p class="as-why muted">Agent text isn't shown here: it is only read for Claude chats on your computer.</p>

      {row ? (
        <div class="as-line">
          <span class={`as-pill ${row.group}`}>{row.status}{since ? ` · ${formatAgo((now - since) / 1000)}` : ""}</span>
        </div>
      ) : null}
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
      {links.length ? <div class="as-links">{links.map(([t, u]) => <a key={t} class="chip" href={u} target="_blank" rel="noopener noreferrer">{t}</a>)}</div> : null}
      {isWatched(labels) ? <div class="as-line">Watching a command: you'll be notified when it finishes</div> : null}

      <div class="as-actions">
        <button class="btn primary" onClick={() => { closeAllSheets(); navigate(hrefOf({ name: "terminal", machineId, address })); }}>Open</button>
        {group === "needs-you" ? QUICK_REPLIES.map((q) => <button key={q} class="btn" disabled={!connected} onClick={reply(q)}>{q}</button>) : null}
        {row ? (
          <button class="btn" disabled={!connected} onClick={act(() => (row.pinned ? session.seen.unpin(address) : session.seen.pin(address)))}>
            {Icon.pin(!!row.pinned)}{row.pinned ? "Unpin" : "Pin"}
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
          <button class="menu-item" onClick={copy(address)}>Copy terminal id</button>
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
