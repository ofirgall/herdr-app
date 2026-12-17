import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface MachineSheetIds { machineId: string }

/** Placeholder until the Machine sheet lands; the signature of `openMachineSheet` is fixed. */
export function MachineSheet(_ids: MachineSheetIds) {
  return (
    <Sheet label="Machine" onClose={closeSheet}>
      <h2>Machine</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openMachineSheet(ids: MachineSheetIds): void {
  openSheet(<MachineSheet {...ids} />);
}
