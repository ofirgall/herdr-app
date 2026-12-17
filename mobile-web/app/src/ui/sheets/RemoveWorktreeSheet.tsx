/**
 * Remove worktree (ux-spec 5.4). No host offers this yet (proposal: Out of scope): the entry shows only when
 * `useFeature("actions.worktree-remove")` says the host lists it, and the sheet talks to a `RemoveBackend`
 * that the host wiring registers once a host has the action (`setRemoveWorktreeBackend`). Until then the
 * sheet is never reachable.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { Sheet } from "../components";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { homeShort } from "./host-call";

export interface RemoveWorktreeIds { machineId: string; spaceId: string }

/** What the host knows about removing the worktree of one space (the desktop's checks). */
export interface RemoveCheck {
  /** The space's name (the session name). */
  name: string;
  /** The worktree's folder. */
  path: string;
  /** It is the repository's main checkout, not a linked worktree. */
  main?: boolean;
  /** Locked: true, or git's reason. */
  locked?: boolean | string;
  /** ez sessions made from this one: they have to be deleted first. */
  children?: string[];
  /** Uncommitted changes. */
  dirty?: boolean;
  /** Submodules with commits that exist nowhere else. */
  unpushed?: string[];
}

export type RemoveResult =
  | { ok: true }
  | { ok: false; kind: "changed" | "terminals" | "error"; message: string };

export interface RemoveBackend {
  check(ids: RemoveWorktreeIds): Promise<RemoveCheck>;
  /** `force`: go on although something changed since the check ("Remove anyway"). */
  remove(ids: RemoveWorktreeIds, o: { force: boolean }): Promise<RemoveResult>;
}

let backend: RemoveBackend | undefined;
/** Registers how this host removes worktrees (none does yet). */
export function setRemoveWorktreeBackend(b: RemoveBackend | undefined): void { backend = b; }

export const HOLD_MS = 800;

/** The reason that blocks removing, if any (the desktop's wording). */
export function blockedReason(c: RemoveCheck): string | null {
  if (c.main) return "This is the repository's main checkout, not a worktree.";
  if (c.locked) return c.locked === true ? "This worktree is locked." : `This worktree is locked: ${c.locked}`;
  if (c.children?.length) return `ez session ${c.name} has child sessions (${c.children.join(", ")}). Delete those first.`;
  return null;
}

/** A button that acts after being held for `HOLD_MS` (pointer or Space/Enter). */
function HoldButton({ label, onDone, disabled }: { label: string; onDone: () => void; disabled?: boolean }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => { clearTimeout(timer.current); timer.current = undefined; setHeld(false); };
  const start = () => {
    if (disabled || timer.current) return;
    setHeld(true);
    timer.current = setTimeout(() => { timer.current = undefined; setHeld(false); onDone(); }, HOLD_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button type="button" class="btn danger block" disabled={disabled} data-holding={held ? "true" : undefined}
      onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") stop(); }}
      onContextMenu={(e) => e.preventDefault()}>
      {held ? "Keep holding…" : label}
    </button>
  );
}

export function RemoveWorktreeSheet({ ids, backend: given }: { ids: RemoveWorktreeIds; backend?: RemoveBackend }) {
  const b = given ?? backend;
  const [check, setCheck] = useState<RemoveCheck | { error: string } | undefined>(undefined);
  const [error, setError] = useState<{ kind: "changed" | "terminals" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!b) return;
    let live = true;
    setCheck(undefined);
    b.check(ids).then((c) => live && setCheck(c), (e) => live && setCheck({ error: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, [b, ids.machineId, ids.spaceId]);

  if (!b) {
    return <Sheet label="Remove worktree" onClose={closeSheet}><h2>Remove worktree</h2><p class="muted">Your computer's Herdr host can't remove worktrees.</p></Sheet>;
  }
  if (!check) return <Sheet label="Remove worktree" onClose={closeSheet}><h2>Remove worktree</h2><p class="muted">Looking at the worktree…</p></Sheet>;
  if ("error" in check) return <Sheet label="Remove worktree" onClose={closeSheet}><h2>Remove worktree</h2><div class="error" role="alert">{check.error}</div></Sheet>;

  const blocked = blockedReason(check);
  const warnings = [
    ...(check.dirty ? ["It has uncommitted changes: they will be lost."] : []),
    ...(check.unpushed?.length ? [`Submodule ${check.unpushed.join(", ")} has commits that aren't pushed anywhere: they will be lost.`] : []),
  ];
  const run = async (force: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await b.remove(ids, { force });
      if (r.ok) { closeAllSheets(); toast(`Removed ${check.name}`); return; }
      setError({ kind: r.kind, message: r.message });
    } catch (e) {
      setError({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  };

  return (
    <Sheet label="Remove worktree" onClose={closeSheet}>
      <h2>Remove worktree {check.name}?</h2>
      <p class="muted">Closes the space and deletes {homeShort(check.path)}. The branch stays.</p>
      {warnings.map((w) => <div key={w} class="error" data-testid="wt-warning">{w}</div>)}
      {blocked ? (
        <div class="error" role="alert" data-testid="wt-blocked">{blocked}</div>
      ) : (
        <>
          {error ? <div class="error" role="alert">{error.message}</div> : null}
          {error?.kind === "changed" ? <button class="btn danger block" disabled={busy} onClick={() => void run(true)}>Remove anyway</button> : null}
          {error?.kind === "terminals" ? <button class="btn block" disabled={busy} onClick={() => { setError(null); void run(false); }}>Check again</button> : null}
          {!error || error.kind === "error" ? (
            warnings.length
              ? <HoldButton label="Hold to remove" disabled={busy} onDone={() => void run(false)} />
              : <button class="btn danger block" disabled={busy} onClick={() => void run(false)}>Remove worktree</button>
          ) : null}
        </>
      )}
      <button class="btn block" onClick={closeSheet}>Cancel</button>
    </Sheet>
  );
}

export function openRemoveWorktreeSheet(ids: RemoveWorktreeIds): void {
  openSheet(<RemoveWorktreeSheet ids={ids} />);
}
