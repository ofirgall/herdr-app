/**
 * The Chats tab's sheets. Long-press on a conversation: the action sheet (Details, Open terminal, Pin,
 * Rename, Move to group, Nest under, Archive). Tap: the conversation sheet (status, fork origin, group,
 * machine, folder, branch, agent, last prompt and reply, Resume or Open). Every change goes through
 * `chats-ops.ts` to the machine's `herdr.conversations`.
 */
import type { Card, ChatRow } from "@herdr/agent-model/conversations.js";
import { spaceFor } from "@herdr/agent-model/resume.js";
import { useEffect, useState } from "preact/hooks";
import { Icon, Sheet } from "../components";
import { ago } from "../format";
import { navigate, terminalHref } from "../route";
import { openAgent } from "../open-agent";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { busy, makeOps } from "../chats-ops";
import { homeOf, newRequestId, resumeChat, tilde } from "../past-chats";
import { useChats, type UseChats } from "../use-chats";
import { useFeature, useHostData, usePrivacy } from "../use-host";
import { openNameSheet } from "./GroupSheet";
import { openWorktreeSheet } from "./WorktreeSheet";

export interface ChatIds { machine: string; key: string }

/** The live row of a chat (the sheets redraw as the list changes). */
function useRow(ids: ChatIds) {
  const services = useServices();
  const c = useChats();
  let row: ChatRow | undefined;
  let card: Card | undefined;
  for (const k of c.view.cards) {
    if (k.machine !== ids.machine) continue;
    const hit = k.rows.find((r: any) => r.kind === "chat" && r.key === ids.key) as ChatRow | undefined;
    if (hit && !row) { row = hit; card = k; }
  }
  const slot = c.slot(ids.machine);
  return { services, c, row, card, slot, ops: makeOps(services) };
}

const gone = (title = "Conversation") => (
  <Sheet label={title} onClose={closeSheet}><h2>{title}</h2><p>This conversation is gone from the list.</p></Sheet>
);

export function openChatSheet(ids: ChatIds): void { openSheet(<ChatSheet {...ids} />); }
export function openChatActions(ids: ChatIds): void { openSheet(<ChatActionsSheet {...ids} />); }

// ------------------------------------------------------------------------------------------ actions

export function ChatActionsSheet(ids: ChatIds) {
  const { row, slot, ops } = useRow(ids);
  const [asking, setAsking] = useState(false);
  if (!row) return gone();
  const online = !!slot?.online && !row.offline;
  const can = online && row.organisable;
  const done = (p: Promise<boolean>) => { void p.then((ok) => { if (ok) closeAllSheets(); }); };
  const title = row.title;
  if (asking) {
    return (
      <Sheet label="Archive" onClose={closeSheet}>
        <div class="sp-confirm" role="alertdialog" aria-label="Archive while busy">
          <h2>Archive {title}?</h2>
          <p>The agent is {row.status === "blocked" || row.status === "error" ? "waiting for you" : "working"}. Archiving closes its pane and stops it.</p>
          <div class="actions">
            <button class="btn" onClick={() => setAsking(false)}>Cancel</button>
            <button class="btn danger" onClick={() => done(ops.archive(slot, row))}>Archive and close</button>
          </div>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet label="Conversation actions" onClose={closeSheet}>
      <h2>{title}</h2>
      <p>{row.machine} · {row.agent}{row.running ? ` · ${row.status ?? "running"}` : " · closed"}</p>
      <div class="sp-actions">
        <button class="menu-item" onClick={() => { closeSheet(); openChatSheet(ids); }}>Details</button>
        {row.running && row.terminal ? (
          <button class="menu-item" disabled={!online} onClick={() => { closeAllSheets(); if (slot) navigate(terminalHref(slot.sessionId, row.terminal!)); }}>Open terminal</button>
        ) : null}
        {row.organisable ? (
          <>
            <button class="menu-item" disabled={!can} onClick={() => done(ops.pin(slot, row))}>{row.pinned === null ? "Pin" : "Unpin"}</button>
            <button class="menu-item" disabled={!can} onClick={() => openNameSheet({ title: "Rename chat", label: "chat name", action: "Rename", initial: row.custom ?? row.title, onSubmit: (name) => { void ops.rename(slot, row, name).then((ok) => { if (ok) closeAllSheets(); }); } })}>Rename</button>
            <button class="menu-item" disabled={!can} onClick={() => openSheet(<MoveToGroupSheet {...ids} />)}>Move to group {Icon.chevron()}</button>
            <button class="menu-item" disabled={!can} onClick={() => openSheet(<NestUnderSheet {...ids} />)}>Nest under {Icon.chevron()}</button>
            {row.archived !== null && !row.running ? (
              <button class="menu-item" disabled={!can} onClick={() => done(ops.unarchive(slot, row))}>Unarchive</button>
            ) : (
              <button class="menu-item danger" disabled={!can} onClick={() => (busy(row) ? setAsking(true) : done(ops.archive(slot, row)))}>
                Archive{row.running ? " · closes its pane" : ""}
              </button>
            )}
          </>
        ) : <p class="muted">This agent reports no session, so it can't be pinned, nested or archived.</p>}
      </div>
      {!online ? <p class="muted">{row.machine} is offline.</p> : null}
    </Sheet>
  );
}

// ------------------------------------------------------------------------------------------ move to group

export function MoveToGroupSheet(ids: ChatIds) {
  const { c, row, slot, ops } = useRow(ids);
  if (!row) return gone("Move to group");
  const groups = c.view.cards.filter((k: Card) => k.machine === ids.machine && k.kind === "group");
  const mine = groups.find((k: Card) => k.rows.some((r: any) => r.kind === "chat" && r.key === row.key));
  const repoName = row.repo.name;
  const done = (p: Promise<boolean>) => { void p.then((ok) => { if (ok) closeAllSheets(); }); };
  return (
    <Sheet label="Move to group" onClose={closeSheet}>
      <h2>Move {row.title} to</h2>
      <p>On {row.machine}. Groups never mix machines.</p>
      {groups.map((g: Card) => (
        <button key={g.id} class="menu-item" aria-current={mine?.id === g.id ? "true" : undefined} onClick={() => done(ops.move(slot, row, g.group))}>
          {g.title}{mine?.id === g.id ? <span class="sp-check">{Icon.check()}</span> : null}
        </button>
      ))}
      <button class="menu-item" aria-current={!mine ? "true" : undefined} onClick={() => done(ops.move(slot, row, null))}>{repoName} (automatic){!mine ? <span class="sp-check">{Icon.check()}</span> : null}</button>
      <button class="menu-item" onClick={() => openNameSheet({ title: "New group", action: "OK", onSubmit: (name) => { void ops.moveToNew(slot, row, name).then((ok) => { if (ok) closeAllSheets(); }); } })}>New group…</button>
    </Sheet>
  );
}

// ------------------------------------------------------------------------------------------ nest under

/** The chats `row` may be nested under: its machine's live, organisable ones except itself and its own descendants. */
export function nestTargets(c: UseChats, row: ChatRow): ChatRow[] {
  const all: ChatRow[] = [];
  for (const k of c.view.cards) if (k.machine === row.machine && k.kind !== "archived") for (const r of k.rows) if (r.kind === "chat") all.push(r as ChatRow);
  const under = new Set<string>([row.key]);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of all) if (r.parent && under.has(r.parent) && !under.has(r.key)) { under.add(r.key); grew = true; }
  }
  const seen = new Set<string>();
  return all.filter((r) => r.organisable && !under.has(r.key) && !seen.has(r.key) && seen.add(r.key));
}

export function NestUnderSheet(ids: ChatIds) {
  const { c, row, slot, ops } = useRow(ids);
  if (!row) return gone("Nest under");
  const targets = nestTargets(c, row);
  const done = (p: Promise<boolean>) => { void p.then((ok) => { if (ok) closeAllSheets(); }); };
  return (
    <Sheet label="Nest under" onClose={closeSheet}>
      <h2>Nest {row.title} under</h2>
      <button class="menu-item" aria-current={row.parent === null ? "true" : undefined} onClick={() => done(ops.nest(slot, row, false, "Top level"))}>Nothing (top level){row.parent === null ? <span class="sp-check">{Icon.check()}</span> : null}</button>
      {row.forkOf && row.parent !== row.forkOf ? <button class="menu-item" onClick={() => done(ops.nest(slot, row, null, "Back under its fork origin"))}>Its fork origin</button> : null}
      {targets.map((t) => (
        <button key={t.key} class="menu-item" aria-current={row.parent === t.key ? "true" : undefined} onClick={() => done(ops.nest(slot, row, t.key, `Nested under ${t.title}`))}>
          {t.title}<span class="muted"> · {t.agent}{t.running ? "" : " · closed"}</span>{row.parent === t.key ? <span class="sp-check">{Icon.check()}</span> : null}
        </button>
      ))}
      {!targets.length ? <p>No other chat on {row.machine} to nest under.</p> : null}
    </Sheet>
  );
}

// ------------------------------------------------------------------------------------------ details

/** The last prompt and reply: a running Claude's transcript (peek), else the chat's own preview from the host. */
function useTurns(row: ChatRow | undefined, host: string | null, privacy: boolean) {
  const services = useServices();
  const peek = useFeature("peek").available;
  const [turns, setTurns] = useState<{ prompt: string; reply: string } | null>(null);
  const id = row?.sessionId;
  const addr = row?.running ? row.terminal : null;
  useEffect(() => {
    const token = services.host.pairing.get()?.token;
    if (!row || !host || !token || privacy || !id) return undefined;
    let live = true;
    void (async () => {
      try {
        if (addr && peek && row.agent === "claude" && !addr.includes("/")) {
          const r = await services.host.api.peek(token, host, addr);
          if (live && r.ok && r.data.available) setTurns({ prompt: r.data.prompt ?? "", reply: r.data.reply ?? "" });
          return;
        }
        const found = await services.host.api.chats(token, { machine: host, q: id });
        if (!found.ok) return;
        const at = found.data.sessions.findIndex((s) => s.id === id);
        if (at < 0) return;
        const p = await services.host.api.chat(token, host, id, { q: id, offset: at });
        if (!live || !p.ok) return;
        const last = (role: string) => [...p.data.turns].reverse().find((t) => t.role === role)?.text ?? "";
        setTurns({ prompt: last("user"), reply: last("agent") });
      } catch { /* no text: the facts alone */ }
    })();
    return () => { live = false; };
  }, [id, addr, host, privacy, peek]);
  return turns;
}

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function ChatSheet(ids: ChatIds) {
  const { services, c, row, card, slot, ops } = useRow(ids);
  const data = useHostData();
  const { hideText } = usePrivacy();
  const resumeFeature = useFeature("actions.resume", slot ? services.chats.hostName(slot) ?? undefined : undefined);
  const [busyNow, setBusy] = useState(false);
  const [error, setError] = useState("");
  const host = slot ? services.chats.hostName(slot) : null;
  const turns = useTurns(row, host, hideText);
  if (!row) return gone();
  const recent = c.caches.get(row.machine)?.recent;
  const folderGone = !row.running && !!row.folder && !!recent?.gone?.includes(row.folder);
  const online = !!slot?.online && !row.offline;
  const home = homeOf([row.folder]);
  const fork = row.forkOf ? c.view.cards.flatMap((k: Card) => k.rows).find((r: any) => r.kind === "chat" && r.key === row.forkOf) as ChatRow | undefined : undefined;
  const branch = host && row.folder ? data?.places.value[`${host}|${row.folder}`] : undefined;
  const spaces = services.machines.get(slot?.sessionId ?? "")?.state.layout.spaces ?? [];
  const spaceId = row.folder ? spaceFor(row.folder, spaces.map((s: any) => ({ id: s.id, folder: s.folder, machine: s.machine ?? null })), slot?.on ?? null) : "";
  const spaceName = spaceId ? spaces.find((s: any) => s.id === spaceId)?.name : "";
  const status = row.running ? (row.status ?? "running") : `closed · ${ago(row.at, c.now)} ago`;
  const privacy = hideText;

  const resume = async () => {
    if (!host || busyNow || !row.sessionId) return;
    const token = services.host.pairing.get()?.token;
    if (!token) return;
    setBusy(true);
    setError("");
    const r = await resumeChat({ api: services.host.api, token }, { machine: host, id: row.sessionId, requestId: newRequestId() });
    setBusy(false);
    if (!r.ok) { setError(r.error); toast(r.error, { error: true }); return; }
    await ops.clearArchive(slot, row);
    closeAllSheets();
    navigate(r.href);
  };
  const main = row.running ? (
    <button class="btn primary block" disabled={!online || !row.terminal} onClick={() => { closeAllSheets(); if (slot && row.terminal) openAgent(services, slot.sessionId, row.terminal); }}>Open</button>
  ) : (
    <>
      <button class="btn primary block" disabled={!online || busyNow || !resumeFeature.available || !row.sessionId}
        onClick={() => (folderGone ? openWorktreeSheet({ machine: row.machine, key: row.key }) : void resume())}>
        {busyNow ? "Resuming…" : folderGone ? "Resume · recreates the worktree first" : spaceName ? `Resume in ${spaceName}` : "Resume in a new space"}
      </button>
      {folderGone ? <p class="muted">{tilde(row.folder, home)} is gone. Resume recreates the worktree first · asks where the branch points.</p> : null}
      {!resumeFeature.available ? <p class="muted">{resumeFeature.reason}</p> : null}
    </>
  );
  const fact = (k: string, v: string | undefined | null) => (v ? <div class="cs-fact"><span class="k">{k}</span><span class="v">{v}</span></div> : null);
  return (
    <Sheet label="Conversation" onClose={closeSheet}>
      <h2>{row.title}</h2>
      <div class="cs-facts">
        {fact("Status", status)}
        {fact("Forked from", fork ? fork.title : row.forkOf ? "a chat not in the list" : null)}
        {fact("Group", card && card.kind !== "archived" ? card.title : card ? "Archived" : null)}
        {fact("Machine", row.machine + (row.offline ? " (offline)" : ""))}
        {fact("Folder", row.folder ? tilde(row.folder, home) : null)}
        {fact("Branch", branch && "branch" in branch ? (branch as any).branch : null)}
        {fact("Agent", [row.agent, row.account].filter(Boolean).join(" · "))}
      </div>
      {!privacy && turns?.prompt ? <div class="cs-turn"><span class="k">Last prompt</span><p>{clip(turns.prompt)}</p></div> : null}
      {!privacy && turns?.reply ? <div class="cs-turn"><span class="k">Last reply</span><p>{clip(turns.reply)}</p></div> : null}
      {error ? <p class="error" role="alert">{error}</p> : null}
      {main}
      <button class="menu-item" onClick={() => { closeSheet(); openChatActions(ids); }}>More actions {Icon.chevron()}</button>
    </Sheet>
  );
}
