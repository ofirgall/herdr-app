import { useEffect, useState } from "preact/hooks";
import type { ChatPreview, ChatTurn } from "../../host/api";
import { Icon } from "../components";
import { useSubscription } from "../hooks";
import { atOf, cached, failureText, hits, homeOf, lastSearch, localTime, rememberRows, terms, tilde } from "../past-chats";
import { hrefOf } from "../route";
import { useServices } from "../services";
import { openResumeSheet, useResume } from "../sheets/ResumeSheet";
import { toast } from "../toasts";
import { AGENT_COLORS } from "../theme";
import { useFeature, useHostData, usePrivacy } from "../use-host";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; preview: ChatPreview }
  /** The host has no preview (old host): the result's own fields only. */
  | { kind: "fields" }
  | { kind: "error"; message: string };

/** `text` with the search words marked. */
function Highlighted({ text, words }: { text: string; words: string[] }) {
  const out: preact.ComponentChildren[] = [];
  let at = 0;
  for (const [a, b] of hits(text, words) as [number, number][]) {
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark>{text.slice(a, b)}</mark>);
    at = b;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

/**
 * A past chat (`#/chat/<machine>/<id>`): header, the conversation with the search words marked, and the
 * Resume bar. The preview comes from the host for this machine's chat; when the host forgot the row (404)
 * the last search is run again on that machine and the preview asked once more.
 */
export function ChatScreen({ machineId, id }: { machineId: string; id: string }) {
  const { host, clipboard } = useServices();
  const data = useHostData();
  useSubscription(host.pairing);
  const { hideText } = usePrivacy();
  const machine = machineId || data?.machine.value || "";
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const feature = useFeature("actions.resume", machine);
  const resume = useResume({ machine, id });

  useEffect(() => {
    const token = host.pairing.get()?.token;
    if (!token) { setLoad({ kind: "fields" }); return; }
    let live = true;
    void (async () => {
      const ask = () => {
        const c = cached(machine, id);
        const q = c ?? { q: lastSearch.q, agent: lastSearch.agent, account: lastSearch.account, offset: 0 };
        return { q, call: host.api.chat(token, machine, id, { q: q.q, ...(q.agent ? { agent: q.agent } : {}), ...(q.account ? { account: q.account } : {}), ...(q.offset ? { offset: q.offset } : {}) }) };
      };
      let r = await ask().call;
      if (!r.ok && r.status === 404) {
        const q = cached(machine, id) ?? { q: lastSearch.q, agent: lastSearch.agent, account: lastSearch.account };
        const found = await host.api.chats(token, { machine, q: q.q, ...(q.agent ? { agent: q.agent } : {}), ...(q.account ? { account: q.account } : {}) });
        if (found.ok) { rememberRows(found.data.sessions, q, 0); r = await ask().call; }
      }
      if (!live) return;
      if (r.ok) setLoad({ kind: "ready", preview: r.data });
      else if (cached(machine, id)) setLoad({ kind: "fields" });
      else setLoad({ kind: "error", message: r.status === 404 ? "That chat is not in the recent results. Search again." : failureText(r, machine) });
    })();
    return () => { live = false; };
  }, [machine, id]);

  const row = cached(machine, id)?.row;
  const p = load.kind === "ready" ? load.preview : undefined;
  const title = p?.title ?? row?.title ?? null;
  const agent = p?.agent ?? (row?.agent as string | null | undefined) ?? null;
  const account = p?.account ?? row?.account ?? "";
  const directory = p?.directory ?? row?.directory ?? null;
  const iso = p ? atOf({ at: p.at }) : row ? atOf(row) : "";
  const home = homeOf([directory]);
  const words = terms(cached(machine, id)?.q ?? lastSearch.q) as string[];
  const color = AGENT_COLORS[agent ?? ""] ?? "var(--accent)";
  const turns: ChatTurn[] = p?.turns ?? (row?.snippet ? [{ role: "other", text: String(row.snippet) }] : []);
  const known = !!(p || row);

  return (
    <div class="screen chat-screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "search" })} aria-label="Back">{Icon.back()}</a>
        <h1>Chat</h1>
        <span class="spacer" />
      </div>
      {load.kind === "error" && !known ? (
        <div class="empty"><div class="big">{load.message}</div></div>
      ) : (
        <>
          <header class="chat-head" style={{ "--agent": color }}>
            <h2 class="chat-title">{hideText ? "(hidden)" : title || "(untitled)"}</h2>
            <div class="chat-meta">
              <span class="machine-tag">{machine}</span>
              <span class="agent-name">{agent ?? "agent"}</span>
              {account && <span class="account-tag">{account}</span>}
            </div>
            {directory && <div class="chat-path">{tilde(directory, home)}</div>}
            {iso && <div class="chat-time">{localTime(iso)}</div>}
          </header>
          <div class="chat-body">
            {load.kind === "loading" ? <p class="muted">loading…</p> : hideText ? <p class="muted">Agent text is hidden.</p> : !turns.length ? <p class="muted">No conversation text.</p> : (
              <>
                {turns.map((t, i) => (
                  <div key={i} class={`turn turn-${t.role === "user" ? "user" : t.role === "agent" ? "agent" : "other"}`}>
                    {t.role === "user" && <span class="turn-who">you</span>}
                    <div class="turn-text"><Highlighted text={t.text} words={words} /></div>
                  </div>
                ))}
                {p?.truncated && <div class="turn turn-other"><div class="turn-text">...</div></div>}
              </>
            )}
          </div>
        </>
      )}
      {known && (
        <div class="chat-bar">
          {!feature.available && <p class="muted bar-note">{feature.reason}</p>}
          {resume.error && <p class="error" role="alert">{resume.error}</p>}
          <div class="actions">
            <button class="btn primary" disabled={resume.busy || !feature.available} onClick={() => void resume.run()}>{resume.busy ? "Resuming…" : "Resume"}</button>
            <button class="btn" disabled={resume.busy || !feature.available} onClick={() => openResumeSheet({ machine, id, folders: true })}>Resume on…</button>
            <button class="btn" onClick={() => { void clipboard.writeText(id).then(() => toast("Copied")); }}>Copy session id</button>
          </div>
        </div>
      )}
    </div>
  );
}
