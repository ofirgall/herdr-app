import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface PrSheetIds { machineId: string; repo: string; number: number }

/** Placeholder until the Pr sheet lands; the signature of `openPrSheet` is fixed. */
export function PrSheet(_ids: PrSheetIds) {
  return (
    <Sheet label="Pr" onClose={closeSheet}>
      <h2>Pr</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openPrSheet(ids: PrSheetIds): void {
  openSheet(<PrSheet {...ids} />);
}
