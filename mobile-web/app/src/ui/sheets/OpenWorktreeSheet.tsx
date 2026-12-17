/**
 * Open worktree (ux-spec 5.4): the repo's checkouts from `GET /api/worktrees`, filtered; a tap goes to the
 * space that shows the checkout, or asks the host to make a space on it.
 */
import { useEffect, useState } from "preact/hooks";
import { qualify } from "../../core";
import type { Worktree, Worktrees } from "../../host/api";
import { Sheet } from "../components";
import { ago } from "../format";
import { useNow } from "../hooks";
import { hrefOf, navigate } from "../route";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { baseName, homeShort, requestId, useHostCall } from "./host-call";
import { defaultTile, followAnswer } from "./NewWorktreeSheet";
import { useSpaceData } from "./space-data";

export interface OpenWorktreeIds { machineId: string; spaceId: string }

type Load = { state: "loading" } | { state: "unavailable"; why: string } | { state: "no-git" } | { state: "ready"; data: Worktrees & { repo: NonNullable<Worktrees["repo"]> } };

export function OpenWorktreeSheet({ ids }: { ids: OpenWorktreeIds }) {
  const { machineId, spaceId } = ids;
  const call = useHostCall();
  const now = useNow();
  const { session, space, node } = useSpaceData(machineId, spaceId);
  const on = node?.machine ?? space?.machine;
  const folder = space?.folder ?? node?.folder ?? "";
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!call || !folder) { setLoad({ state: "unavailable", why: "This needs your computer's Herdr host." }); return; }
    let live = true;
    void call.api.worktrees(call.token, folder, on ?? undefined).then((w) => {
      if (!live) return;
      if (!w.ok) setLoad({ state: "unavailable", why: w.unavailable ? "This needs a newer Herdr host on your computer." : w.error });
      else if (!w.data.repo) setLoad({ state: "no-git" });
      else setLoad({ state: "ready", data: w.data as Worktrees & { repo: NonNullable<Worktrees["repo"]> } });
    });
    return () => { live = false; };
  }, [call?.token, folder, on]);

  if (!session || !node) {
    return <Sheet label="Open worktree" onClose={closeSheet}><h2>Open worktree</h2><p class="muted">This space is gone.</p></Sheet>;
  }

  const open = async (w: Worktree) => {
    if (busy) return;
    if (w.space) { closeAllSheets(); navigate(hrefOf({ name: "space", machineId, spaceId: qualify(w.space, on) })); return; }
    if (!call) return;
    setBusy(true);
    setError("");
    const o = await call.api.newSpaceOptions(call.token, on ?? undefined);
    const r = await call.api.newSpace(call.token, { requestId: requestId(), ...(on ? { machine: on } : {}), folder: w.path, tile: defaultTile(o.ok ? o.data : null) });
    if (!r.ok) { setError(r.error); setBusy(false); toast(r.error, { error: true }); return; }
    followAnswer(r.data, { machineId, on, branch: w.branch ?? baseName(w.path) });
  };

  const title = load.state === "ready" ? `Open worktree of ${baseName(load.data.repo.main)} · ${load.data.worktrees.length + load.data.more} checkouts` : "Open worktree";
  const f = filter.trim().toLowerCase();
  const rows = load.state === "ready" ? load.data.worktrees.filter((w) => !f || `${w.branch ?? "detached"} ${w.path}`.toLowerCase().includes(f)) : [];

  return (
    <Sheet label="Open worktree" onClose={closeSheet}>
      <h2>{title}</h2>
      {load.state === "loading" ? <p class="muted">Looking at the repository…</p> : null}
      {load.state === "unavailable" ? <p class="muted" role="status">{load.why}</p> : null}
      {load.state === "no-git" ? <p class="muted">{homeShort(folder) || "This folder"} is not in a git repository.</p> : null}
      {load.state === "ready" ? (
        <>
          <input class="mono" value={filter} placeholder="filter worktrees" aria-label="filter worktrees" autocapitalize="off" autocorrect="off" spellcheck={false}
            onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
          {rows.length ? rows.map((w) => (
            <button class="menu-item wt-row" key={w.path} disabled={busy} onClick={() => void open(w)} style="display: block; height: auto; padding: 8px 4px; width: 100%">
              <span style="display: flex; gap: 8px; align-items: baseline">
                <b>{w.branch ?? "detached"}</b>
                {w.main ? <small class="muted">main checkout</small> : null}
                <small class="muted" style="margin-left: auto">{w.space ? "open" : w.lastCommitAt ? ago(w.lastCommitAt, now) : ""}</small>
              </span>
              <span class="mono muted" style="display: block; font-size: 12px">{homeShort(w.path)}</span>
            </button>
          )) : <p class="muted">No matching worktrees.</p>}
          {load.data.more ? <p class="muted">+{load.data.more} more not listed</p> : null}
          {error ? <div class="error" role="alert">{error}</div> : null}
        </>
      ) : null}
    </Sheet>
  );
}

export function openOpenWorktreeSheet(ids: OpenWorktreeIds): void {
  openSheet(<OpenWorktreeSheet ids={ids} />);
}
