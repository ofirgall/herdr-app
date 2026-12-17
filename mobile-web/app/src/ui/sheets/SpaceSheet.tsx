import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface SpaceSheetIds { machineId: string; spaceId: string }

/** Placeholder until the Space sheet lands; the signature of `openSpaceSheet` is fixed. */
export function SpaceSheet(_ids: SpaceSheetIds) {
  return (
    <Sheet label="Space" onClose={closeSheet}>
      <h2>Space</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openSpaceSheet(ids: SpaceSheetIds): void {
  openSheet(<SpaceSheet {...ids} />);
}
