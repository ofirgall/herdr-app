import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface TabSheetIds { machineId: string; spaceId: string; tabId: string }

/** Placeholder until the Tab sheet lands; the signature of `openTabSheet` is fixed. */
export function TabSheet(_ids: TabSheetIds) {
  return (
    <Sheet label="Tab" onClose={closeSheet}>
      <h2>Tab</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openTabSheet(ids: TabSheetIds): void {
  openSheet(<TabSheet {...ids} />);
}
