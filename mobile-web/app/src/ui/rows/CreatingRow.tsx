import { useEffect, useRef } from "preact/hooks";
import type { CreatingNode } from "../../model/tree-types";
import { openSheet, closeSheet } from "../sheets";
import { Sheet } from "../components";
import { longPress } from "../hooks";
import { useHostData } from "../use-host";

/** The create the phone just started: its row scrolls into view once, when Spaces shows it (design D13). */
let pending: { id: string; until: number } | null = null;
const FOCUS_MS = 15_000;

export function focusCreating(id: string, now = Date.now()): void {
  pending = { id, until: now + FOCUS_MS };
}

/** An ez create job (ux-spec 3.6): a dashed row after the repo's worktrees. Not tappable; a long press tells more. */
export function CreatingRow({ node }: { node: CreatingNode }) {
  const hd = useHostData();
  const el = useRef<HTMLDivElement>(null);
  const id = node.key.replace(/^c:/, "");
  useEffect(() => {
    if (!pending || pending.id !== id) return;
    const live = Date.now() < pending.until;
    pending = null;
    if (live) el.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [id]);
  const note = () => {
    const fact = hd?.creates.value.find((c) => c.id === id);
    openSheet(
      <Sheet label="Creating" onClose={closeSheet}>
        <h2>{node.name}</h2>
        {node.failed ? (
          <>
            <p>ez could not make this worktree.</p>
            {fact?.error ? <div class="error" role="alert">{fact.error}</div> : null}
          </>
        ) : <p>ez is making this worktree.</p>}
      </Sheet>,
    );
  };
  const press = longPress(note);
  return (
    <div ref={el} class={`creating ${node.failed ? "failed" : ""}`} data-key={node.key}
      onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
      <span class="cdot-pulse" />
      <span class="cname">{node.name}</span>
      <span class="cnote">{node.failed ? "failed" : `creating…${node.stage ? ` ${node.stage}` : ""}`}</span>
    </div>
  );
}
