import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

/** Placeholder until the Reset sheet lands; the signature of `openResetSheet` is fixed. */
export function ResetSheet() {
  return (
    <Sheet label="Reset" onClose={closeSheet}>
      <h2>Reset</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openResetSheet(): void {
  openSheet(<ResetSheet />);
}
