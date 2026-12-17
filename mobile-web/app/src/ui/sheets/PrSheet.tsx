/** The PR sheet (ux-spec 4.3): the desktop's PR card and its two popups in one scroll. */
import { useState } from "preact/hooks";
import { branchAgents } from "@herdr/agent-model/pull-requests.js";
import { locate } from "../../core";
import { Sheet, StatusMark } from "../components";
import { gitSource, opener } from "../git";
import { useNow, useSubscription } from "../hooks";
import { findPr, buildPrSheet, type PrToken } from "../../model/prs";
import { navigate, hrefOf } from "../route";
import { useAgentLinks } from "../open-agent";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { PrIcon } from "../pr-icons";
import { useFeature } from "../use-host";
import { viaHost } from "./host-call";
import { openNewWorktreeSheet } from "./NewWorktreeSheet";
import { openThreadsSheet } from "./ThreadsSheet";

export interface PrSheetIds { machineId: string; repo: string; number: number }

export const STATE_TONE: Record<string, string> = { open: "open", draft: "draft", queued: "queued", merged: "merged", closed: "closed" };

export function Glyph({ t }: { t: PrToken }) {
  return (
    <span class={`pr-glyph ${t.color}${t.pulse ? " pulse" : ""}`} title={t.tip}>
      <PrIcon color={t.color} />{t.text}{t.count ? <b>{t.count}</b> : null}
    </span>
  );
}

export function PrSheet({ machineId, repo, number }: PrSheetIds) {
  const links = useAgentLinks();
  const { machines, clipboard } = useServices();
  useSubscription(machines);
  const now = useNow();
  const session = machines.get(machineId);
  const found = findPr(session?.state.prs, number, repo);
  const [more, setMore] = useState(false);
  const makeHost = useFeature("actions.new-space").available;
  if (!found || !session) {
    return (
      <Sheet label="Pull request" onClose={closeSheet}>
        <h2>#{number}</h2>
        <p class="muted">This pull request is not in the list any more.</p>
      </Sheet>
    );
  }
  const v = buildPrSheet(found.pr, { now, slug: found.slug });
  const name = found.slug.split("/").pop() || found.slug;
  const copy = (text: string) => { void clipboard.writeText(text).then(() => toast("Copied")); };

  // Block 7: agents on the branch, else its spaces.
  const git = gitSource.value;
  const st = session.state;
  const on = v.branch
    ? (branchAgents({
        agents: st.rows.filter((r) => !r.child), spaces: st.layout.spaces,
        agentGit: (a: { address: string }) => git?.agent?.(a.address) ?? null,
        spaceGit: (s: { id: string }) => git?.space?.(s.id) ?? null,
      }) as Record<string, { agents: string[]; spaces: string[] }>)[v.branch]
    : undefined;
  const agents = (on?.agents ?? []).map((a: string) => st.rows.find((r) => r.address === a)).filter(Boolean) as typeof st.rows[number][];
  const spaces = (on?.spaces ?? []).map((id: string) => st.layout.spaces.find((s) => s.id === id)).filter(Boolean) as typeof st.layout.spaces;
  // Create workspace: a worktree for the PR's branch, made from a space of the same repo (one on the branch,
  // an agent's, or one named like the repo); offered only where the host makes spaces.
  const repoName = found.slug.split("/").pop() ?? found.slug;
  const base = spaces[0]
    ?? (agents[0] ? locate(st.layout, agents[0].address)?.space : undefined)
    ?? st.layout.spaces.find((s) => (s.folder ?? "").split(/[/\\]/).filter(Boolean).pop() === repoName);
  const canCreate = !!v.branch && !!base && makeHost && viaHost(session) && st.status.kind === "connected";
  const go = (href: string) => { closeAllSheets(); navigate(href); };
  const first = v.newestThread;

  return (
    <Sheet label="Pull request" onClose={closeSheet}>
      <h2 class="pr-title"><span class={`pr-dot ${v.state}`} />{v.words.length ? v.words.map((w, i) => (
        <span key={i}>{i ? " " : ""}{w.url ? <a href={w.url} target="_blank" rel="noopener noreferrer">{w.text}</a> : w.ticket ? <span class="ticket">{w.text}</span> : w.text}</span>
      )) : v.title}</h2>
      <div class="pr-meta">
        {v.url ? <a class="pr-num" href={v.url} target="_blank" rel="noopener noreferrer">#{v.number}</a> : <span class="pr-num">#{v.number}</span>}
        <span class={`pr-pill ${STATE_TONE[v.state] ?? ""}`}>{v.pill}</span>
        {v.author ? <span>{v.author}</span> : null}
        {v.diff ? <span>{v.diff}</span> : null}
        {v.age ? <span>{v.age}</span> : null}
      </div>
      {v.description ? <p class="pr-desc">{v.description}</p> : null}

      {!v.merged && v.checks ? (
        <section class="pr-block" aria-label="Checks">
          <div class="pr-line">{v.checks.summary || "Checks"}</div>
          {v.checks.items.map((c, i) => (
            <a key={i} class="pr-check" href={c.url ?? undefined} target="_blank" rel="noopener noreferrer">
              <span class={`pr-glyph ${c.state === "fail" ? "ci_fail" : "ci_run"}`}><PrIcon color={c.state === "fail" ? "ci_fail" : "ci_run"} /></span><span class="name">{c.name}</span><span class="state">{c.state === "fail" ? "failed" : "running"}</span>
            </a>
          ))}
          {v.checks.empty ? <div class="pr-note">{v.checks.empty}</div> : null}
          {v.checks.more && v.checks.pageUrl ? <a class="pr-more" href={v.checks.pageUrl} target="_blank" rel="noopener noreferrer">{v.checks.more} more</a> : null}
        </section>
      ) : null}

      {!v.merged && (v.review || v.conflicts) ? (
        <div class="pr-line pr-review">
          {v.review ? <span class={`pr-glyph ${v.review.word === "Approved" ? "approved" : v.review.word === "Changes" ? "changes" : "review"}`}>{v.review.word}{v.review.who.length ? ` ${v.review.who.join(", ")}` : ""}</span> : null}
          {v.conflicts ? <span class="pr-glyph conflict">Conflicts</span> : null}
        </div>
      ) : null}

      {!v.merged && (v.chips || v.threadsFallback.length) ? (
        <section class="pr-block" aria-label="Threads">
          {v.chips ? (
            <div class="pr-chips">
              {v.chips.map((c) => (
                <button key={c.who} class="chip" onClick={() => openThreadsSheet({ machineId, repo: found.slug, number, who: c.who })}>{c.who} {c.count}</button>
              ))}
            </div>
          ) : <div class="pr-line">{v.threadsFallback.join(" · ")}</div>}
          {first ? (
            <a class="pr-thread" href={first.url ?? undefined} target="_blank" rel="noopener noreferrer">
              <div class="head"><b>{first.author}</b>{first.path ? <span>{first.path}</span> : null}{first.replies ? <span>{first.replies}</span> : null}{first.age ? <span>{first.age}</span> : null}</div>
              <div class="bubble">{first.body}</div>
            </a>
          ) : null}
        </section>
      ) : null}

      {!v.merged ? (
        <section class="pr-block" aria-label="On this branch">
          {agents.length ? agents.map((r) => (
            <button key={r.address} class="pr-where" onClick={() => go(links.href(r.machineId, r.address))}>
              <StatusMark group={r.group} /><span class="name">{r.program || "agent"}</span><span class="space">{r.place}</span>
            </button>
          )) : spaces.length ? spaces.map((s) => (
            <button key={s.id} class="pr-where" onClick={() => go(hrefOf({ name: "space", machineId, spaceId: s.id }))}>
              <span class="name">{s.name}</span><span class="space">{v.branch}</span>
            </button>
          )) : <div class="pr-note">No space for this repo. Open a space in a {name} checkout first.</div>}
          {canCreate ? (
            <button class="pr-where pr-create" onClick={() => openNewWorktreeSheet({ machineId, spaceId: base!.id, branch: v.branch })}>
              <span class="name">Create workspace</span><span class="space">{v.branch}</span>
            </button>
          ) : null}
        </section>
      ) : null}

      <div class="pr-actions">
        {v.url ? <button class="btn primary" onClick={() => opener.open(v.url!)}>Open PR</button> : null}
        {v.checks?.pageUrl ? <button class="btn" onClick={() => opener.open(v.checks!.pageUrl!)}>Checks</button> : null}
        {first?.url ? <button class="btn" onClick={() => opener.open(first.url!)}>Threads</button> : null}
        {v.url ? <button class="btn" onClick={() => copy(v.url!)}>Copy link</button> : null}
        <button class="btn" aria-expanded={more} onClick={() => setMore(!more)}>More</button>
      </div>
      {more ? (
        <div class="pr-more-list">
          {v.branch ? <button class="menu-item" onClick={() => copy(v.branch)}>Copy branch name</button> : null}
          <button class="menu-item" onClick={() => opener.open(v.repoUrl!)}>Open the repo's pull requests</button>
        </div>
      ) : null}
    </Sheet>
  );
}

export function openPrSheet(ids: PrSheetIds): void {
  openSheet(<PrSheet {...ids} />);
}
