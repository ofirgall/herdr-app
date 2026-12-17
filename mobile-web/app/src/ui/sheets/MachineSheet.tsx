import { targetKey } from "../../core";
import { Sheet } from "../components";
import { navigate } from "../route";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { machineLabel } from "../machine-status";
import { useServices } from "../services";
import { useFeature } from "../use-host";
import { usePhoneLayout } from "../phone-layout";
import { Pills } from "./parts";
import { useTreeOf } from "./space-data";

/** `on`: a machine this one's core reaches, when the sheet is for that machine and not the stored one. */
export interface MachineSheetIds { machineId: string; on?: string | null }

/** The machine header's sheet: what it is, how it is connected, and what can be done there. */
export function MachineSheet({ machineId, on }: MachineSheetIds) {
  const { problems } = useServices();
  const canCreate = useFeature("actions.new-space").available;
  const layout = usePhoneLayout();
  const { session, tree } = useTreeOf(machineId);
  const node = tree.machines.find((m) => m.machineId === machineId && (m.machine ?? null) === (on ?? null));
  if (!session || !node) {
    return (
      <Sheet label="Machine" onClose={closeSheet}>
        <h2>Machine</h2>
        <p>This machine is gone.</p>
      </Sheet>
    );
  }
  const scope = targetKey(machineId, on);
  const cfg = session.config;
  const label = machineLabel(session.state.status, session.state.version, problems.value[machineId]);
  const where = on ? `through ${session.config.name}` : cfg.source === "host" ? "This computer" : "Added by hand";
  const state = on ? `${node.connected ? "Connected" : node.reason ?? "Not connected"}` : label.text;
  const { spaces, agents, blocked, counts } = node.summary;
  return (
    <Sheet label="Machine" onClose={closeSheet}>
      <h2>{node.name}</h2>
      <p>{where}</p>
      <div class="sp-facts"><div>{state}</div></div>
      <div class="sp-facts">{spaces} {spaces === 1 ? "space" : "spaces"} · {agents} {agents === 1 ? "agent" : "agents"} · {blocked} blocked</div>
      <Pills counts={counts} />
      <div class="sp-actions">
        {canCreate && (on || cfg.source === "host") && node.connected ? (
          <button class="menu-item" onClick={() => { closeAllSheets(); navigate({ name: "new-space", machineId, ...(on ? { on } : {}) }); }}>New space there</button>
        ) : null}
        <button class="menu-item" onClick={() => { layout.setFolded(scope, node.key, !node.folded); closeSheet(); }}>{node.folded ? "Unfold" : "Fold"}</button>
        {!node.connected && !on ? <button class="menu-item" onClick={() => { session.retry(); closeSheet(); }}>Retry</button> : null}
        <button class="menu-item" onClick={() => { closeAllSheets(); navigate("#/machines"); }}>Open in Machines</button>
      </div>
    </Sheet>
  );
}

export function openMachineSheet(ids: MachineSheetIds): void {
  openSheet(<MachineSheet {...ids} />);
}
