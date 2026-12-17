/** Fork this chat (stub: a later task builds it). `openForkSheet(ids)` is the entry point screens call. */
import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface ForkIds { machineId: string; address: string; }

export function ForkSheet({ ids }: { ids: ForkIds }) {
  void ids;
  return (
    <Sheet label="Fork this chat" onClose={closeSheet}>
      <h2>Fork this chat</h2>
      <p>Not available yet.</p>
    </Sheet>
  );
}

export function openForkSheet(ids: ForkIds): void {
  openSheet(<ForkSheet ids={ids} />);
}
