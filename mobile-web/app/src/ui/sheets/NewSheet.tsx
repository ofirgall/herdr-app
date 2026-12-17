import { spaceTitle } from "../../model/space-title";
import { Sheet } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { useFeature } from "../use-host";
import { openNewWorktreeSheet } from "./NewWorktreeSheet";
import { openOpenWorktreeSheet } from "./OpenWorktreeSheet";

/** The `+` sheet (ux-spec 2.6). Items that need the host are absent without one. */
export function NewSheet() {
  const newSpace = useFeature("actions.new-space").available;
  const resume = useFeature("actions.resume").available;
  const ez = useFeature("ez").available;
  const go = (hash: string) => { closeAllSheets(); navigate(hash); };
  return (
    <Sheet label="New" onClose={closeSheet}>
      <h2>New</h2>
      {newSpace ? <button class="menu-item primary" onClick={() => go(hrefOf({ name: "new-space" }))}>New space</button> : null}
      <button class="menu-item" onClick={() => go(hrefOf({ name: "new" }))}>New agent in an open space</button>
      {resume ? <button class="menu-item" onClick={() => go(hrefOf({ name: "search", chats: true }))}>Resume a past chat</button> : null}
      {newSpace && ez ? <button class="menu-item" onClick={() => openSheet(<PickSpace title="New worktree of…" open={openNewWorktreeSheet} />)}>New worktree of…</button> : null}
      {newSpace ? <button class="menu-item" onClick={() => openSheet(<PickSpace title="Open an existing worktree…" open={openOpenWorktreeSheet} />)}>Open an existing worktree…</button> : null}
      <button class="menu-item" onClick={() => go(hrefOf({ name: "add-machine" }))}>Add a machine</button>
    </Sheet>
  );
}

/** The worktree sheets are about one space's repository: pick which. */
function PickSpace({ title, open }: { title: string; open(ids: { machineId: string; spaceId: string }): void }) {
  const { machines } = useServices();
  useSubscription(machines);
  const spaces = machines.list().filter((s) => s.config.source === "host").flatMap((s) =>
    s.state.layout.spaces.filter((sp) => !sp.machine).map((sp) => ({ machineId: s.config.id, id: sp.id, name: spaceTitle(sp), folder: sp.folder })));
  return (
    <Sheet label={title} onClose={closeSheet}>
      <h2>{title}</h2>
      <p>Which space's project?</p>
      {spaces.length ? spaces.map((s) => (
        <button key={`${s.machineId}/${s.id}`} class="menu-item" onClick={() => { closeSheet(); closeSheet(); open({ machineId: s.machineId, spaceId: s.id }); }}>{s.name}</button>
      )) : <p>No spaces yet.</p>}
    </Sheet>
  );
}

export function openNewSheet(): void {
  openSheet(<NewSheet />);
}
