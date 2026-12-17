/** Open worktree (stub: a later task builds it). `openOpenWorktreeSheet(ids)` is the entry point screens call. */
import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface OpenWorktreeIds { machineId: string; spaceId: string; }

export function OpenWorktreeSheet({ ids }: { ids: OpenWorktreeIds }) {
  void ids;
  return (
    <Sheet label="Open worktree" onClose={closeSheet}>
      <h2>Open worktree</h2>
      <p>Not available yet.</p>
    </Sheet>
  );
}

export function openOpenWorktreeSheet(ids: OpenWorktreeIds): void {
  openSheet(<OpenWorktreeSheet ids={ids} />);
}
