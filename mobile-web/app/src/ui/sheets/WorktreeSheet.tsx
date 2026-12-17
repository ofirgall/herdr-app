import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";
/** Recreate a deleted worktree: where the branch points (task 5.7). */
export function WorktreeSheet({ machine }: { machine: string; key: string }) {
  return <Sheet label="Recreate worktree" onClose={closeSheet}><h2>Recreate worktree on {machine}</h2></Sheet>;
}
export const openWorktreeSheet = (ids: { machine: string; key: string }) => openSheet(<WorktreeSheet {...ids} />);
