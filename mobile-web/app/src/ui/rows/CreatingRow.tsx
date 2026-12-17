import type { CreatingNode } from "../../model/tree-types";
import { openSheet, closeSheet } from "../sheets";
import { Sheet } from "../components";
import { longPress } from "../hooks";

/** An ez create job (ux-spec 3.6): a dashed row after the repo's worktrees. Not tappable. */
export function CreatingRow({ node }: { node: CreatingNode }) {
  const note = () => openSheet(
    <Sheet label="Creating" onClose={closeSheet}>
      <h2>{node.name}</h2>
      <p>ez is making this worktree.</p>
    </Sheet>,
  );
  const press = longPress(note);
  return (
    <div class={`creating ${node.failed ? "failed" : ""}`} data-key={node.key}
      onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
      <span class="cdot-pulse" />
      <span class="cname">{node.name}</span>
      <span class="cnote">{node.failed ? "failed" : `creating…${node.stage ? ` ${node.stage}` : ""}`}</span>
    </div>
  );
}
