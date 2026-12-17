/**
 * Resume a past chat (design D16, ux-spec 5.5). Always on the chat's machine: Resume opens the terminal that
 * runs it, else asks the host to start fr's resume command in a new space; "Resume on…" picks another folder of
 * that machine (its open and recent folders, or a typed path). `openResumeSheet(ids)` is the entry point screens call.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { Sheet } from "../components";
import { cached, homeOf, newRequestId, resumeChat, tilde } from "../past-chats";
import { navigate } from "../route";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { useFeature, usePrivacy } from "../use-host";

export interface ResumeIds {
  machine: string;
  id: string;
  /** Opens at the folder list ("Resume on…"). */
  folders?: boolean;
  /** Asks first (a lineage link): "Open this chat again?". */
  confirm?: boolean;
}

interface FolderChoice { path: string; label: string; tag?: string }

/** The shared "run it" state: busy, the error line, and a `requestId` that retries keep. */
export function useResume(ids: ResumeIds) {
  const { host } = useServices();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ folder: string; id: string } | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const run = async (folder?: string) => {
    const token = host.pairing.get()?.token;
    if (!token || busy) return;
    const key = folder ?? "";
    if (!request.current || request.current.folder !== key) request.current = { folder: key, id: newRequestId() };
    setBusy(true);
    setError("");
    const r = await resumeChat({ api: host.api, token }, { machine: ids.machine, id: ids.id, requestId: request.current.id, ...(folder ? { folder } : {}) });
    if (!live.current) return;
    setBusy(false);
    if (!r.ok) { setError(r.error); toast(r.error, { error: true }); return; }
    request.current = null;
    closeAllSheets();
    navigate(r.href);
  };
  return { busy, error, run };
}

export function ResumeSheet({ ids }: { ids: ResumeIds }) {
  const { clipboard } = useServices();
  const { hideText } = usePrivacy();
  const feature = useFeature("actions.resume", ids.machine);
  const row = cached(ids.machine, ids.id)?.row;
  const { busy, error, run } = useResume(ids);
  const [view, setView] = useState<"main" | "folders">(ids.folders ? "folders" : "main");
  const [asked, setAsked] = useState(!ids.confirm);
  const dir = row?.directory ?? null;
  const home = homeOf([dir]);
  const copy = () => { void clipboard.writeText(ids.id).then(() => toast("Copied")); };

  if (view === "folders") return <FoldersView ids={ids} home={home} dir={dir} busy={busy} error={error} run={run} back={() => setView("main")} />;
  const where = dir ? `${tilde(dir, home)} on ${ids.machine}` : `${ids.machine}'s home folder`;
  return (
    <Sheet label="Resume chat" onClose={closeSheet}>
      <h2>{asked ? "Resume chat" : "Open this chat again?"}</h2>
      {row && <p class="muted">{hideText ? "(hidden)" : row.title || "(untitled)"} · {ids.machine}</p>}
      {!asked ? (
        <>
          <p>It resumes in a new space in {where}.</p>
          <div class="actions"><button class="btn" onClick={closeSheet}>Cancel</button><button class="btn primary" onClick={() => setAsked(true)}>Open</button></div>
        </>
      ) : (
        <>
          {!feature.available && <p class="muted">{feature.reason}</p>}
          {error && <p class="error" role="alert">{error}</p>}
          <button class="btn primary block" disabled={busy || !feature.available} onClick={() => void run()}>{busy ? "Resuming…" : "Resume"}</button>
          <button class="menu-item" disabled={busy || !feature.available} onClick={() => setView("folders")}>Resume on…</button>
          <button class="menu-item" onClick={copy}>Copy session id</button>
        </>
      )}
    </Sheet>
  );
}

/** Folders of the chat's machine only: its open spaces and recent folders, or a typed path. */
function FoldersView({ ids, home, dir, busy, error, run, back }: { ids: ResumeIds; home: string; dir: string | null; busy: boolean; error: string; run: (folder?: string) => Promise<void>; back: () => void }) {
  const { host } = useServices();
  const [choices, setChoices] = useState<FolderChoice[] | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    const token = host.pairing.get()?.token;
    if (!token) { setChoices([]); return; }
    let live = true;
    void host.api.newSpaceOptions(token, ids.machine).then((r) => {
      if (!live) return;
      const cards: any[] = r.ok ? r.data.cards ?? [] : [];
      if (!r.ok) setNote(`Can't list ${ids.machine}'s folders: ${r.error}. Type a path instead.`);
      const list: FolderChoice[] = [];
      if (dir) list.push({ path: dir, label: tilde(dir, home), tag: "chat's folder" });
      for (const c of cards) if (c?.path && c.path !== dir) list.push({ path: c.path, label: tilde(c.path, home), tag: (c.tags ?? []).join(" ") || undefined });
      setChoices(list);
    });
    return () => { live = false; };
  }, [ids.machine]);
  const path = (() => {
    const t = typed.trim();
    if (t.startsWith("/")) return t;
    if ((t === "~" || t.startsWith("~/")) && home) return home + t.slice(1);
    return "";
  })();
  return (
    <Sheet label="Resume on" onClose={closeSheet}>
      <h2>Resume on…</h2>
      <p class="muted">A folder on {ids.machine}</p>
      {note && <p class="muted">{note}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {choices === null ? <p class="muted">loading…</p> : (
        <div class="folder-list">
          {choices.map((c) => (
            <button key={c.path} class="menu-item folder" disabled={busy} onClick={() => void run(c.path)}>
              <span class="folder-path">{c.label}</span>{c.tag && <span class="folder-tag">{c.tag}</span>}
            </button>
          ))}
        </div>
      )}
      <input class="folder-input" type="text" placeholder="/path/on/this/machine" aria-label="Folder path" autocapitalize="off" autocorrect="off" spellcheck={false}
        value={typed} onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
      <div class="actions">
        <button class="btn" onClick={back}>Back</button>
        <button class="btn primary" disabled={busy || !path} onClick={() => void run(path)}>{busy ? "Resuming…" : "Resume here"}</button>
      </div>
    </Sheet>
  );
}

export function openResumeSheet(ids: ResumeIds): void {
  openSheet(<ResumeSheet ids={ids} />);
}
