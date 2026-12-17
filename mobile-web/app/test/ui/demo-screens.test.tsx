// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { createDemoServices } from "../../src/demo";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { SettingsScreen } from "../../src/ui/screens/Settings";
import { HostWiring } from "../../src/ui/host-wiring";
import { openAgentSheet } from "../../src/ui/sheets/AgentSheet";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, mount } from "./render";
import { until } from "./setup";

const Top = () => <>{sheets.value.at(-1)}</>;
let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); });

/** The demo services (as `npm run dev:demo` builds them) draw the Inbox, Spaces, an agent sheet and Settings. */
describe("demo mode screens", () => {
  it("shows the failed watched command, the failed job, groups, nesting, and a full agent sheet; Settings has the new switches", async () => {
    localStorage.clear();
    const services = await createDemoServices();
    cleanup.push(() => services.hostData?.dispose(), () => services.machines.dispose());
    await until(() => services.machines.get("vps")?.state.status.kind === "connected", "vps connected", 6000);
    const inbox = await mount(services, <><HostWiring /><AgentsScreen /></>);
    cleanup.push(inbox.unmount);
    // t11 finished `npm test` with exit 1; t6's `just build` with exit 0.
    await until(() => $$(inbox.root, "[data-testid=command-row]").length === 2, "command rows", 4000);
    expect($$(inbox.root, "[data-testid=command-row]")[0]!.textContent).toContain("npm test finished (exit 1)");
    // The scripted dark-mode create fails ~9 s after the stream opens.
    await until(() => $$(inbox.root, "[data-testid=job-row]").length === 1, "failed job row", 12000);
    expect($(inbox.root, "[data-testid=job-row]")!.textContent).toContain("Couldn't create dark-mode");
    await inbox.unmount();

    const spaces = await mount(services, <SpacesScreen />);
    cleanup.push(spaces.unmount);
    await until(() => $$(spaces.root, ".sname").length > 3, "spaces");
    expect($$(spaces.root, ".ghead .gname").map((e) => e.textContent)).toContain("Work");
    expect($$(spaces.root, ".sname").map((e) => e.textContent)).toEqual(expect.arrayContaining(["checkout-v2-fix", "api"]));
    await spaces.unmount();

    const sheet = await mount(services, <><HostWiring /><Top /></>);
    cleanup.push(sheet.unmount);
    await act(() => { openAgentSheet({ machineId: "vps", address: "t1" }); });
    await until(() => !!$(sheet.root, ".sheet"), "sheet");
    await until(() => !!$(sheet.root, ".as-prompt"), "agent sheet text " + sheet.root.textContent, 4000);

    const settings = await mount(services, <SettingsScreen />);
    cleanup.push(settings.unmount);
    await until(() => /Command finished/.test(settings.root.textContent ?? "") && /Worktrees/.test(settings.root.textContent ?? ""), "switches", 3000);
  }, 30000);
});
