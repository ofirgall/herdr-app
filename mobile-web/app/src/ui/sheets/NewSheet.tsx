import { Sheet } from "../components";
import { navigate } from "../route";
import { closeSheet, openSheet } from "../sheets";

/** The `+` sheet. Signature of `openNewSheet` is fixed; later tasks add New space and the rest. */
export function NewSheet() {
  const go = (hash: string) => { closeSheet(); navigate(hash); };
  return (
    <Sheet label="New" onClose={closeSheet}>
      <h2>New</h2>
      <button class="menu-item" onClick={() => go("#/new")}>New agent in an open space</button>
      <button class="menu-item" onClick={() => go("#/machines/add")}>Add a machine</button>
    </Sheet>
  );
}

export function openNewSheet(): void {
  openSheet(<NewSheet />);
}
