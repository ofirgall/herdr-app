/** The Pull requests tab (ux-spec 2.4): the computer's `herdr.pull-requests` document, read only. */
import { useRef, useState } from "preact/hooks";
import { readPrDoc } from "../../core/meta";
import type { MachineSession } from "../../core";
import { buildPrsModel, type PrRepo, type PrRow } from "../../model/prs";
import { Icon } from "../components";
import { PrIcon } from "../pr-icons";
import { Glyph, openPrSheet } from "../sheets/PrSheet";
import { opener } from "../git";
import { longPress, useNow, useSubscription } from "../hooks";
import { useServices } from "../services";
import { toast } from "../toasts";

export const MERGED_PREF = "prs.merged";
const PULL_PX = 70;

/** The paired computer's session (its document is the one that is polled), else the first with a document. */
export function prSession(sessions: readonly MachineSession[]): MachineSession | undefined {
  return sessions.find((s) => s.config.source === "host") ?? sessions.find((s) => s.state.prs !== undefined) ?? sessions[0];
}

export function PrsScreen() {
  const { machines, store, clipboard } = useServices();
  useSubscription(machines);
  useSubscription(store);
  const now = useNow();
  const session = prSession(machines.list());
  const [local, setLocal] = useState<{ base: unknown; value: unknown } | undefined>();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const showMerged = store.getPref(MERGED_PREF) !== "off";
  const start = useRef<number | null>(null);

  const base = session?.state.prs;
  // A document read by hand holds until the session's own copy changes.
  const value = local && local.base === base ? local.value : base;
  const connecting = !session || (session.state.status.kind === "connecting" && value === undefined);

  const reread = async () => {
    const core = session?.connectedCore;
    if (!session || !core || busy) return;
    setBusy(true);
    try { setLocal({ base, value: await readPrDoc(core) }); } catch { toast("Could not read the list from your computer.", { error: true }); } finally { setBusy(false); }
  };

  const touch = {
    onTouchStart: (e: TouchEvent) => { start.current = (e.currentTarget as HTMLElement).scrollTop <= 0 ? e.touches[0]!.clientY : null; },
    onTouchEnd: (e: TouchEvent) => {
      const y = start.current;
      start.current = null;
      if (y !== null && e.changedTouches[0]!.clientY - y > PULL_PX) void reread();
    },
  };

  const model = connecting ? null : buildPrsModel(value === undefined ? null : value, { now, showMerged });

  return (
    <div class="screen with-tabs prs-screen" {...touch}>
      <div class="prs-head">
        <div>
          <h1 class="screen-title">Pull requests</h1>
          <div class="prs-sub">{model?.kind === "ok" ? model.subtitle : ""}</div>
        </div>
        <button class="icon-btn" aria-label="Pull requests menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{Icon.more()}</button>
      </div>
      {menu ? (
        <div class="prs-menu" role="menu">
          <button class="menu-item" role="menuitemcheckbox" aria-checked={showMerged} onClick={() => { store.setPref(MERGED_PREF, showMerged ? "off" : undefined); setMenu(false); }}>
            Show merged: {showMerged ? "on" : "off"}
          </button>
          <button class="menu-item" role="menuitem" disabled={!session?.connectedCore || busy} onClick={() => { setMenu(false); void reread(); }}>Refresh</button>
        </div>
      ) : null}
      {busy ? <div class="prs-note" role="status">Refreshing…</div> : null}
      {!model ? <div class="prs-note">Loading…</div> : model.kind === "none" ? (
        <div class="empty"><div class="big">{model.title}</div><div>{model.hint}</div></div>
      ) : model.kind === "unreadable" ? (
        <div class="empty">
          <div class="big">{model.title}</div>
          <button class="btn" onClick={() => void clipboard.writeText(model.details).then(() => toast("Copied"))}>Copy details</button>
        </div>
      ) : (
        <>
          {model.banner ? <div class="pr-banner" role="alert">⚠ {model.banner.text}</div> : null}
          {model.empty ? <div class="empty"><div class="big">No pull requests</div></div> : null}
          {model.repos.map((r) => <Repo key={r.slug} repo={r} machineId={session!.config.id} />)}
        </>
      )}
    </div>
  );
}

function Repo({ repo, machineId }: { repo: PrRepo; machineId: string }) {
  return (
    <section class="pr-repo" aria-label={repo.name}>
      <button class="pr-repo-head" onClick={() => opener.open(repo.url)}>
        <span class="name">{repo.name}</span>
        {repo.error ? <span class="warn" aria-label="error">⚠</span> : <span class="count">{repo.open}</span>}
      </button>
      {repo.error ? <div class="pr-banner" role="alert">⚠ {repo.error}</div> : null}
      {repo.rows.map((row) => <Row key={row.number} row={row} repo={repo} machineId={machineId} />)}
    </section>
  );
}

function Row({ row, repo, machineId }: { row: PrRow; repo: PrRepo; machineId: string }) {
  const [open, setOpen] = useState(false);
  const show = () => openPrSheet({ machineId, repo: repo.slug, number: row.number });
  const press = longPress(show);
  const c = row.checks;
  return (
    <div class={`pr-row${row.dim ? " dim" : ""}`} data-number={row.number}>
      <div
        class="pr-main" role="button" tabIndex={0}
        onClick={() => { if (!press.consumed()) show(); }}
        onKeyDown={(e) => { if (e.key === "Enter") show(); }}
        onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel}
        onContextMenu={press.onContextMenu}
      >
        <div class="body">
          <div class="line1"><span class="pr-id">{row.label}</span> <span class="title">{row.title}</span></div>
          <div class="line2"><span class="branch">{row.branch}</span>{row.glyphs.map((g, i) => <Glyph key={i} t={g} />)}</div>
        </div>
        {c ? (
          <button class={`chev-btn${open ? " open" : ""}`} aria-label={open ? "Hide checks" : "Show checks"} aria-expanded={open}
            onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()}>
            {Icon.chevron()}
          </button>
        ) : null}
      </div>
      {c && open ? (
        <div class="pr-checks">
          {c.items.map((k, i) => (
            <a key={i} class="pr-check" href={k.url ?? undefined} target="_blank" rel="noopener noreferrer">
              <span class={`pr-glyph ${k.state === "fail" ? "ci_fail" : "ci_run"}`}><PrIcon color={k.state === "fail" ? "ci_fail" : "ci_run"} /></span><span class="name">{k.name}</span>
            </a>
          ))}
          {c.summary ? (c.pageUrl ? <a class="pr-summary" href={c.pageUrl} target="_blank" rel="noopener noreferrer">{c.summary}</a> : <div class="pr-summary">{c.summary}</div>) : null}
        </div>
      ) : null}
    </div>
  );
}
