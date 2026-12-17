/**
 * Resume a chat whose worktree was deleted: where should its branch point? The choices come from the host
 * (`GET /api/chats/worktree`, the shared `resume.worktreePlan`): the local branch, its remote, a new branch from
 * the default branch, or another ref typed here. Create & resume recreates the worktree first, then resumes in
 * a new space nested under the repo's space. Cancel creates and starts nothing.
 */
import { useEffect, useState } from "preact/hooks";
import type { ChatWorktree, WorktreeChoice } from "../../host/api";
import { Sheet } from "../components";
import { navigate } from "../route";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { makeOps } from "../chats-ops";
import { failureText, homeOf, newRequestId, resumeChat, tilde } from "../past-chats";
import { toast } from "../toasts";
import { useChats } from "../use-chats";

export interface WorktreeIds { machine: string; key: string }

type Load = { kind: "loading" } | { kind: "ready"; plan: NonNullable<ChatWorktree["plan"]>; folder: string } | { kind: "none"; folder: string; gone: boolean } | { kind: "error"; message: string };

export function WorktreeSheet({ machine, key }: WorktreeIds) {
  const services = useServices();
  const c = useChats();
  const slot = c.slot(machine);
  let row: any;
  for (const card of c.view.cards) if (card.machine === machine && !row) row = card.rows.find((r: any) => r.kind === "chat" && r.key === key);
  const host = slot ? services.chats.hostName(slot) : null;
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [choice, setChoice] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id: string | undefined = row?.sessionId ?? undefined;

  useEffect(() => {
    const token = services.host.pairing.get()?.token;
    if (!host || !token || !id) { setLoad({ kind: "error", message: "This chat can't be resumed from here right now." }); return undefined; }
    let live = true;
    void services.host.api.chatWorktree(token, host, id).then((r) => {
      if (!live) return;
      if (!r.ok) setLoad({ kind: "error", message: failureText(r, machine) });
      else if (!r.data.plan) setLoad({ kind: "none", folder: r.data.folder, gone: r.data.gone });
      else { setLoad({ kind: "ready", plan: r.data.plan, folder: r.data.folder }); setChoice(r.data.plan.choices[0]?.id ?? ""); }
    }, (e) => { if (live) setLoad({ kind: "error", message: String((e as Error).message) }); });
    return () => { live = false; };
  }, [host, id]);

  const request = useState(() => newRequestId())[0];
  const go = async (o: { worktree?: string; ref?: string }) => {
    const token = services.host.pairing.get()?.token;
    if (!host || !token || !id || busy) return;
    setBusy(true);
    setError("");
    const r = await resumeChat({ api: services.host.api, token }, { machine: host, id, requestId: request, ...o });
    setBusy(false);
    if (!r.ok) { setError(r.error); toast(r.error, { error: true }); return; }
    if (row) await makeOps(services).clearArchive(slot, row);
    closeAllSheets();
    navigate(r.href);
  };

  if (!row) return <Sheet label="Recreate worktree" onClose={closeSheet}><h2>Recreate worktree</h2><p>This conversation is gone from the list.</p></Sheet>;
  const folder = load.kind === "ready" || load.kind === "none" ? load.folder : row.folder;
  const home = homeOf([folder]);
  if (load.kind === "ready") {
    const picked: WorktreeChoice | undefined = load.plan.choices.find((x) => x.id === choice);
    const ok = !!picked && (!picked.needsRef || typed.trim() !== "");
    return (
      <Sheet label="Recreate worktree" onClose={closeSheet}>
        <h2>Recreate the worktree</h2>
        <p>{tilde(folder, home)} is gone. Where should its branch point?</p>
        <div class="wt-choices" role="radiogroup" aria-label="Where the branch points">
          {load.plan.choices.map((x) => (
            <label key={x.id} class={`wt-choice ${choice === x.id ? "on" : ""}`}>
              <input type="radio" name="wt" checked={choice === x.id} onChange={() => setChoice(x.id)} />
              <span class="wl">{x.label}</span>
              {x.id === "new" && x.branch ? <span class="muted"> · as {x.branch}</span> : null}
            </label>
          ))}
        </div>
        {picked?.needsRef ? (
          <input class="wt-ref" type="text" aria-label="branch, tag or commit" placeholder="branch, tag or commit" value={typed} autocapitalize="off" autocorrect="off" spellcheck={false}
            onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
        ) : null}
        {error ? <p class="error" role="alert">{error}</p> : null}
        <div class="actions">
          <button class="btn" onClick={closeSheet}>Cancel</button>
          <button class="btn primary" disabled={!ok || busy} onClick={() => void go({ worktree: choice, ...(picked?.needsRef ? { ref: typed.trim() } : {}) })}>{busy ? "Creating…" : "Create and resume"}</button>
        </div>
      </Sheet>
    );
  }
  if (load.kind === "none") {
    return (
      <Sheet label="Resume" onClose={closeSheet}>
        <h2>Resume in the home folder?</h2>
        <p>{tilde(folder, home)} is gone{load.gone ? " and was not a worktree of a known repository" : ""}, so there is nothing to recreate. The chat opens in the home folder.</p>
        <div class="actions"><button class="btn" onClick={closeSheet}>Cancel</button><button class="btn primary" disabled={busy} onClick={() => void go({})}>{busy ? "Resuming…" : "Resume"}</button></div>
      </Sheet>
    );
  }
  return (
    <Sheet label="Recreate worktree" onClose={closeSheet}>
      <h2>Recreate the worktree</h2>
      {load.kind === "error" ? <p class="error" role="alert">{load.message}</p> : <p>Looking at the branches…</p>}
      <div class="actions"><button class="btn" onClick={closeSheet}>Cancel</button></div>
    </Sheet>
  );
}

export const openWorktreeSheet = (ids: WorktreeIds): void => openSheet(<WorktreeSheet {...ids} />);
