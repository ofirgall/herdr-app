import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface ThreadsSheetIds { machineId: string; repo: string; number: number }

/** Placeholder until the Threads sheet lands; the signature of `openThreadsSheet` is fixed. */
export function ThreadsSheet(_ids: ThreadsSheetIds) {
  return (
    <Sheet label="Threads" onClose={closeSheet}>
      <h2>Threads</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openThreadsSheet(ids: ThreadsSheetIds): void {
  openSheet(<ThreadsSheet {...ids} />);
}
