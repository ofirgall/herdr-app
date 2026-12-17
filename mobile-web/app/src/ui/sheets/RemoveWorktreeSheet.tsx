/** Remove worktree (stub: a later task builds it). `openRemoveWorktreeSheet(ids)` is the entry point screens call. */
import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface RemoveWorktreeIds { machineId: string; spaceId: string; }

export function RemoveWorktreeSheet({ ids }: { ids: RemoveWorktreeIds }) {
  void ids;
  return (
    <Sheet label="Remove worktree" onClose={closeSheet}>
      <h2>Remove worktree</h2>
      <p>Not available yet.</p>
    </Sheet>
  );
}

export function openRemoveWorktreeSheet(ids: RemoveWorktreeIds): void {
  openSheet(<RemoveWorktreeSheet ids={ids} />);
}
