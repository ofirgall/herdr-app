import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface GroupSheetIds { machineId: string; groupId: string }

/** Placeholder until the Group sheet lands; the signature of `openGroupSheet` is fixed. */
export function GroupSheet(_ids: GroupSheetIds) {
  return (
    <Sheet label="Group" onClose={closeSheet}>
      <h2>Group</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openGroupSheet(ids: GroupSheetIds): void {
  openSheet(<GroupSheet {...ids} />);
}
