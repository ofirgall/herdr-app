import { useState } from "preact/hooks";
import { localId, startAgent } from "../../core";
import { newAdoptionId } from "@herdr/agent-model/adoption.js";
import { Sheet } from "../components";
import { estimateTermSize } from "../format";
import { navigate, terminalHref } from "../route";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { hiddenNames, paneCount, tabName } from "./parts";
import { tabOf, useSpaceData } from "./space-data";

export interface TabSheetIds { machineId: string; spaceId: string; tabId: string }

/** A tab's facts (the desktop's tab hover preview, without the split skeleton) and New tab here. */
export function TabSheet({ machineId, spaceId, tabId }: TabSheetIds) {
  const { session, space } = useSpaceData(machineId, spaceId);
  const [busy, setBusy] = useState(false);
  const found = tabOf(space, tabId);
  if (!session || !space || !found) {
    return (
      <Sheet label="Tab" onClose={closeSheet}>
        <h2>Tab</h2>
        <p>This tab is gone.</p>
      </Sheet>
    );
  }
  const { tab, number } = found;
  const n = paneCount(tab);
  const away = hiddenNames(session, tab);
  const connected = session.state.status.kind === "connected";

  // The default shell, in the space's folder, labeled for this space with a tab id of its own (design D4): the
  // computer adopts it as a new tab. `true` ends at once and leaves the machine's login shell open (launchArgv).
  const newTab = async () => {
    setBusy(true);
    try {
      const size = estimateTermSize(window.innerWidth, window.innerHeight);
      const address = await startAgent(session, {
        program: "true", cwd: space.folder, ...size,
        space: localId(space.id, space.machine), tab: newAdoptionId(), ...(space.machine ? { on: space.machine } : {}),
      });
      closeAllSheets();
      navigate(terminalHref(machineId, address));
    } catch (e) {
      setBusy(false);
      toast(e instanceof Error ? e.message : String(e), { error: true });
    }
  };

  return (
    <Sheet label="Tab" onClose={closeSheet}>
      <h2>{number} · {tabName(session, tab)}</h2>
      <div class="sp-facts">
        <div>{n} {n === 1 ? "pane" : "panes"}</div>
        {tab.zoom ? <div>{tab.zoom.kind === "group" ? "group zoomed" : "pane zoomed"}</div> : null}
        {away.length ? <div>minimized: {away.join(", ")}</div> : null}
      </div>
      <div class="sp-actions">
        {/* Rename, Close and "Let Herdr name this tab again" only when the host reports it can carry them out; none does yet. */}
        <button class="btn primary block" disabled={!connected || busy} onClick={() => void newTab()}>{busy ? "Starting…" : "New tab here"}</button>
      </div>
    </Sheet>
  );
}

export function openTabSheet(ids: TabSheetIds): void {
  openSheet(<TabSheet {...ids} />);
}
