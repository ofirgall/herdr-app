/**
 * New worktree of a repo (ux-spec 5.4): the desktop's explanation, a branch field and Create. The host makes
 * the worktree (`POST /api/actions/new-space` with a branch, `parent` = the space the sheet was opened from).
 */
import { useEffect, useState } from "preact/hooks";
import { qualify } from "../../core";
import type { NewSpaceAnswer, NewSpaceOptions, Worktrees } from "../../host/api";
import { Sheet } from "../components";
import { hrefOf, navigate, terminalHref } from "../route";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { baseName, requestId, useHostCall } from "./host-call";
import { useSpaceData } from "./space-data";

export interface NewWorktreeIds {
  machineId: string;
  spaceId: string;
  /** Opened from the space's own sheet: the worktree is nested under it on the computer (`parent`). Default true. */
  nested?: boolean;
  /** A branch to start the field with (the PR sheet's Create workspace). */
  branch?: string;
}

export const EZ_TEXT = "A new ez session and a space on its worktree. A branch that exists is checked out; a new one starts from origin's main, or from the main checkout's branch when that isn't main.";
export const GIT_TEXT = "A new space on a git worktree of this repository. A branch that exists is checked out; a new one starts from here.";

type Info = { state: "loading" } | { state: "no-git" } | { state: "unavailable"; why: string } | { state: "ready"; repo: NonNullable<Worktrees["repo"]>; options: NewSpaceOptions | null };

/** The tile a bare new space uses: the computer's default (`tag: "default"`), else the first. */
export const defaultTile = (o: { tiles: any[] } | null | undefined): string => (o?.tiles ?? []).find((t) => t?.tag === "default")?.key ?? o?.tiles?.[0]?.key ?? "terminal";

/** What to do with a new-space answer made for `branch` on a space of `session`. Shared with Open worktree. */
export function followAnswer(a: NewSpaceAnswer, o: { machineId: string; on?: string | null; branch?: string; existed?: string }): void {
  closeAllSheets();
  if ("terminal" in a) { navigate(terminalHref(o.machineId, a.terminal)); return; }
  if ("focus" in a) {
    toast(`${o.branch ?? "That branch"} already has a space`);
    navigate(hrefOf({ name: "space", machineId: o.machineId, spaceId: qualify(a.focus, o.on) }));
    return;
  }
  toast(`Creating ${o.branch ?? "worktree"} · Its space opens when the worktree is ready.`);
  navigate(hrefOf({ name: "spaces" }));
}

export function NewWorktreeSheet({ ids }: { ids: NewWorktreeIds }) {
  const { machineId, spaceId } = ids;
  const call = useHostCall();
  const { session, space, node } = useSpaceData(machineId, spaceId);
  const on = node?.machine ?? space?.machine;
  const folder = space?.folder ?? node?.folder ?? "";
  const [info, setInfo] = useState<Info>({ state: "loading" });
  const [branch, setBranch] = useState(ids.branch ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!call || !folder) { setInfo({ state: "unavailable", why: "This needs your computer's Herdr host." }); return; }
    let live = true;
    void (async () => {
      const w = await call.api.worktrees(call.token, folder, on ?? undefined);
      if (!live) return;
      if (!w.ok) { setInfo({ state: "unavailable", why: w.unavailable ? "This needs a newer Herdr host on your computer." : w.error }); return; }
      if (!w.data.repo) { setInfo({ state: "no-git" }); return; }
      const o = await call.api.newSpaceOptions(call.token, on ?? undefined);
      if (live) setInfo({ state: "ready", repo: w.data.repo, options: o.ok ? o.data : null });
    })();
    return () => { live = false; };
  }, [call?.token, folder, on]);

  if (!session || !node) {
    return <Sheet label="New worktree" onClose={closeSheet}><h2>New worktree</h2><p class="muted">This space is gone.</p></Sheet>;
  }
  const repoName = info.state === "ready" ? baseName(info.repo.main) : baseName(folder);
  const title = info.state === "ready" ? `New worktree of ${repoName}` : "New worktree";
  const typed = branch.trim();

  const create = async (e: Event) => {
    e.preventDefault();
    if (info.state !== "ready" || !call || busy) return;
    if (!typed) { setError("Type a branch name."); return; }
    setBusy(true);
    setError("");
    const r = await call.api.newSpace(call.token, {
      requestId: requestId(), ...(on ? { machine: on } : {}), folder: info.repo.main, tile: defaultTile(info.options), branch: typed,
      ...(ids.nested === false ? {} : { parent: localSpace(spaceId, on) }),
    });
    if (!r.ok) { setError(r.error); setBusy(false); return; }
    followAnswer(r.data, { machineId, on, branch: typed });
  };

  return (
    <Sheet label="New worktree" onClose={closeSheet}>
      <h2>{title}</h2>
      {info.state === "loading" ? <p class="muted">Looking at the repository…</p> : null}
      {info.state === "no-git" ? <p class="muted">{folder ? folder.replace(/^\/(?:home|Users)\/[^/]+/, "~") : "This folder"} is not in a git repository.</p> : null}
      {info.state === "unavailable" ? <p class="muted" role="status">{info.why}</p> : null}
      {info.state === "ready" ? (
        <form class="form" onSubmit={create}>
          <p class="muted" data-testid="wt-explain">{info.options?.ez ? EZ_TEXT : GIT_TEXT}</p>
          <label class="field">
            <span>Branch name</span>
            <input value={branch} placeholder="branch name" autocapitalize="off" autocorrect="off" spellcheck={false} aria-label="branch name"
              onInput={(e) => { setBranch((e.target as HTMLInputElement).value); setError(""); }} />
          </label>
          {error ? <div class="error" role="alert">{error}</div> : null}
          <button class="btn primary block" type="submit" disabled={busy}>{busy ? "Creating…" : "Create"}</button>
        </form>
      ) : null}
    </Sheet>
  );
}

/** A space id as its machine's own document names it (`mb-air/<id>` → `<id>`). */
const localSpace = (id: string, on?: string | null): string => (on && id.startsWith(`${on}/`) ? id.slice(on.length + 1) : id);

export function openNewWorktreeSheet(ids: NewWorktreeIds): void {
  openSheet(<NewWorktreeSheet ids={ids} />);
}
