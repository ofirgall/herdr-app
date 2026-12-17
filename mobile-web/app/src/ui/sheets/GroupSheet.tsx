import { useState } from "preact/hooks";
import { targetKey } from "../../core";
import { isPhoneGroup, newPhoneGroupId } from "../../layout-overrides/types";
import { Sheet } from "../components";
import { usePhoneLayout } from "../phone-layout";
import { navigate } from "../route";
import { useFeature } from "../use-host";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { Pills } from "./parts";
import { groupsOfMachine, locateGroup, useTreeOf } from "./space-data";

/** `groupId`: a group's id; `""` (or "ungrouped") is Ungrouped. */
export interface GroupSheetIds { machineId: string; groupId: string }

/** The group header's sheet. Everything here changes the phone's own layout; nothing reaches the computer. */
export function GroupSheet({ machineId, groupId }: GroupSheetIds) {
  const layout = usePhoneLayout();
  const { session, tree } = useTreeOf(machineId);
  const [confirming, setConfirming] = useState(false);
  const canCreate = useFeature("actions.new-space").available;
  const found = locateGroup(tree, machineId, groupId);
  if (!session || !found) {
    return (
      <Sheet label="Group" onClose={closeSheet}>
        <h2>Group</h2>
        <p>This group is gone.</p>
      </Sheet>
    );
  }
  const { machine, group } = found;
  const scope = targetKey(machineId, machine.machine);
  const siblings = groupsOfMachine(machine).filter((g) => !g.minimized);
  const at = siblings.findIndex((g) => g.id === group.id);
  const phone = !group.ungrouped && isPhoneGroup(group.id!);
  const { spaces, agents } = group.summary;
  const lastGroup = siblings.at(-1)?.id ?? null;

  const newGroup = () => openNameSheet({
    title: "New group", action: "OK",
    onSubmit: (name) => { layout.add(scope, { kind: "newGroup", id: newPhoneGroupId(), name, after: lastGroup }); closeAllSheets(); },
  });

  if (group.ungrouped) {
    return (
      <Sheet label="Group" onClose={closeSheet}>
        <h2><i>{group.name}</i></h2>
        <p>{machine.name}</p>
        <Header spaces={spaces} agents={agents} counts={group.summary.counts} />
        <div class="sp-actions"><button class="menu-item" onClick={newGroup}>New group</button></div>
      </Sheet>
    );
  }
  const id = group.id!;
  const move = (after: string | null) => { layout.add(scope, { kind: "moveGroup", group: id, after }); closeSheet(); };
  return (
    <Sheet label="Group" onClose={closeSheet}>
      <h2><i>{group.name}</i>{phone ? <span class="sp-phone" title="Only on this phone"> phone</span> : null}</h2>
      <p>{machine.name}</p>
      <Header spaces={spaces} agents={agents} counts={group.summary.counts} />
      {confirming ? (
        <div class="sp-confirm" role="alertdialog" aria-label="Delete group">
          <p>Delete group {group.name}? Its {spaces} {spaces === 1 ? "space goes" : "spaces go"} to Ungrouped. Nothing is closed.</p>
          <div class="actions">
            <button class="btn" onClick={() => setConfirming(false)}>Cancel</button>
            <button class="btn danger" onClick={() => { layout.add(scope, { kind: "deleteGroup", group: id }); closeAllSheets(); }}>Delete</button>
          </div>
        </div>
      ) : (
        <div class="sp-actions">
          {canCreate && !group.minimized ? (
            <button class="menu-item" onClick={() => { closeAllSheets(); navigate({ name: "new-space", machineId, ...(machine.machine ? { on: machine.machine } : {}), group: id }); }}>New space in {group.name}</button>
          ) : null}
          <button class="menu-item" onClick={() => { layout.setFolded(scope, group.key, !group.folded); closeSheet(); }}>{group.folded ? "Unfold" : "Fold"}</button>
          {!group.minimized && at > 0 ? <button class="menu-item" onClick={() => move(siblings[at - 2]?.id ?? null)}>Move up</button> : null}
          {!group.minimized && at >= 0 && at < siblings.length - 1 ? <button class="menu-item" onClick={() => move(siblings[at + 1]!.id)}>Move down</button> : null}
          <button class="menu-item" onClick={newGroup}>New group</button>
          <button class="menu-item" onClick={() => openNameSheet({ title: "Rename group", action: "Rename", initial: group.name, onSubmit: (name) => { layout.add(scope, { kind: "renameGroup", group: id, name }); closeAllSheets(); } })}>Rename</button>
          <button class="menu-item" onClick={() => { layout.add(scope, { kind: group.minimized ? "restore" : "minimize", target: id, of: "group" }); closeAllSheets(); }}>{group.minimized ? "Restore" : "Minimize"}</button>
          <button class="menu-item danger" onClick={() => setConfirming(true)}>Delete</button>
        </div>
      )}
    </Sheet>
  );
}

function Header({ spaces, agents, counts }: { spaces: number; agents: number; counts: Parameters<typeof Pills>[0]["counts"] }) {
  return (
    <>
      <div class="sp-facts">{spaces} {spaces === 1 ? "space" : "spaces"} · {agents} {agents === 1 ? "agent" : "agents"}</div>
      <Pills counts={counts} />
    </>
  );
}

export interface NameSheetOptions {
  title: string;
  /** The OK button's word ("OK", "Rename"). */
  action: string;
  initial?: string;
  /** The field's label and aria-label (default "group name"). */
  label?: string;
  /** Called with the trimmed name; the sheet then closes itself. */
  onSubmit(name: string): void;
}

/** The name sheet of New group and Rename: field "group name", Cancel and OK, "Type a name." for an empty one. */
export function NameSheet({ title, action, initial = "", label = "group name", onSubmit }: NameSheetOptions) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const submit = (e: Event) => {
    e.preventDefault();
    const name = value.trim();
    if (!name) { setError("Type a name."); return; }
    onSubmit(name);
    closeSheet();
  };
  return (
    <Sheet label={title} onClose={closeSheet}>
      <h2>{title}</h2>
      <form class="form" onSubmit={submit}>
        <label class="field">
          <span>{label}</span>
          <input type="text" value={value} aria-label={label} aria-invalid={error ? "true" : undefined} autocapitalize="off" autocorrect="off" spellcheck={false}
            autofocus onInput={(e) => { setValue((e.target as HTMLInputElement).value); setError(""); }} />
        </label>
        {error ? <div class="sp-error" role="alert">{error}</div> : null}
        <div class="actions">
          <button type="button" class="btn" onClick={closeSheet}>Cancel</button>
          <button type="submit" class="btn primary">{action}</button>
        </div>
      </form>
    </Sheet>
  );
}

export function openNameSheet(o: NameSheetOptions): void {
  openSheet(<NameSheet {...o} />);
}

export function openGroupSheet(ids: GroupSheetIds): void {
  openSheet(<GroupSheet {...ids} />);
}
