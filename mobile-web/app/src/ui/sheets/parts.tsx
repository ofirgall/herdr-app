/** Pieces the Space screen and the sheets share: PR tokens, status pills, the tab's terminals as labels. */
import { programOf, statusWord, type MachineSession, type TabInfo } from "../../core";
import { classifyWebUrl } from "../../host/web";
import { findPr } from "../../model/prs";
import type { PrInfo, StatusCount } from "../../model/tree-types";
import { openPrSheet } from "./PrSheet";
import { PrIcon } from "../pr-icons";

export const STATUS_WORD: Record<string, string> = { blocked: "blocked", working: "working", done: "done", idle: "idle" };

export function Pills({ counts, watching }: { counts: readonly StatusCount[]; watching?: number }) {
  return (
    <div class="sp-pills">
      {counts.map((c) => <span key={c.status} class={`sp-pill ${c.status}`}><b>{c.count}</b> {STATUS_WORD[c.status]}</span>)}
      {watching ? <span class="sp-pill watch">watching {watching} {watching === 1 ? "command" : "commands"}</span> : null}
    </div>
  );
}

export function PrTokens({ pr }: { pr: PrInfo }) {
  return (
    <span class="sp-ptoks">
      {pr.tokens.map((t, i) => <span key={i} class={`ptok ${t.color ?? t.kind}`} title={t.tip}><PrIcon color={t.color} />{t.count ? t.count : ""}{t.text}</span>)}
    </span>
  );
}

/** The PR of a branch: tokens and title; a tap opens the PR sheet when the pull-requests document knows it. */
export function PrStrip({ pr, session, big }: { pr: PrInfo; session: MachineSession | undefined; big?: boolean }) {
  const slug = session ? findPr(session.state.prs, pr.number)?.slug : undefined;
  const body = (
    <>
      <PrTokens pr={pr} />
      {pr.title ? <span class="sp-pr-title">{pr.title}</span> : null}
    </>
  );
  return slug && session
    ? <button class={`sp-pr ${big ? "big" : ""}`} onClick={() => openPrSheet({ machineId: session.config.id, repo: slug, number: pr.number })}>{body}</button>
    : <div class={`sp-pr ${big ? "big" : ""}`}>{body}</div>;
}

/** What a terminal of a tab is called: its program and title as the agent rows say it. */
export function terminalLabel(session: MachineSession, address: string): string {
  const { terminals, rows } = session.state;
  const rec = terminals.find((t) => t.address === address);
  const row = rows.find((r) => r.address === address);
  return row ? `${row.program || "agent"}${rec?.title ? ` · ${rec.title}` : ""}` : rec?.title || (rec ? programOf(rec) : "") || "terminal";
}

export const terminalWord = (session: MachineSession, address: string): string => {
  const rec = session.state.terminals.find((t) => t.address === address);
  return rec ? statusWord(rec.status) ?? "" : "ended";
};

/** The words for panes a tab keeps put away. */
export function hiddenNames(session: MachineSession, tab: TabInfo): string[] {
  return [
    ...(tab.hidden ?? []).map((a) => terminalLabel(session, a)),
    ...(tab.webs ?? []).filter((w) => w.hidden).map((w) => classifyWebUrl(w.url).label),
  ];
}

/** A tab's panes: terminals and web panes. */
export const paneCount = (tab: TabInfo): number => tab.terminals.length + (tab.webs?.length ?? 0);
