import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface AgentSheetIds { machineId: string; address: string }

/** Placeholder until the Agent sheet lands; the signature of `openAgentSheet` is fixed. */
export function AgentSheet(_ids: AgentSheetIds) {
  return (
    <Sheet label="Agent" onClose={closeSheet}>
      <h2>Agent</h2>
      <p>Coming soon</p>
    </Sheet>
  );
}

export function openAgentSheet(ids: AgentSheetIds): void {
  openSheet(<AgentSheet {...ids} />);
}
