/** New worktree (stub: a later task builds it). `openNewWorktreeSheet(ids)` is the entry point screens call. */
import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface NewWorktreeIds { machineId: string; spaceId: string; }

export function NewWorktreeSheet({ ids }: { ids: NewWorktreeIds }) {
  void ids;
  return (
    <Sheet label="New worktree" onClose={closeSheet}>
      <h2>New worktree</h2>
      <p>Not available yet.</p>
    </Sheet>
  );
}

export function openNewWorktreeSheet(ids: NewWorktreeIds): void {
  openSheet(<NewWorktreeSheet ids={ids} />);
}
