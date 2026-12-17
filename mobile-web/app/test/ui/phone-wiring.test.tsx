// @vitest-environment jsdom
/** Batch B wired together: the shared layout store, the pill, pins, the marks, Restore, the sheets' entry points. */
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { App } from "../../src/ui/App";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  closeAllSheets();
  history.replaceState(null, "", "#/");
});

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const sp = (id: string, name: string, terminals: string[] = []) => ({
  id, name, folder: `/code/${name}`,
  tabs: terminals.length ? [{ id: `${id}-c`, name: "", root: { id: `${id}-r`, type: "row", children: terminals.map((t) => block(`${id}-${t}`, t)) } }] : [],
});
const doc = { spaces: [sp("a", "api", ["t1"]), sp("b", "web", ["t2"]), sp("c", "docs")] };
const meta = { v: 1, spaces: { c: { minimized: true } }, groups: [] };

async function screen() {
  const env = makeServices({
    vps: { terminals: [agentRecord("t1", "blocked", { turn: 1 }), agentRecord("t2", "working")], setup: (peer) => { peer.on("doc.get", (p: any) => ({ value: p.name === "herdr-app" ? doc : p.name === "herdr.space-meta" ? meta : null, version: 1 })); } },
  });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  await until(() => (env.services.machines.get("vps")?.state.layout.spaces.length ?? 0) > 0, "layout");
  const m = await mount(env.services, <><SpacesScreen /><SheetTop /></>);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  return { ...env, ...m };
}
const SheetTop = () => <>{sheets.value.at(-1)}</>;

describe("phone batch b wiring", () => {
  it("a change on the shared store shows the pill and the pin section; Reset opens the reset sheet", async () => {
    const m = await screen();
    expect($(m.root, '[data-testid="phone-layout-pill"]')).toBeNull();
    await act(() => { m.services.store.layout.add("vps", { kind: "pin", space: "b" }); });
    expect($(m.root, '[data-testid="phone-layout-pill"]')).not.toBeNull();
    expect($$(m.root, '[data-testid="pinned-section"] .sname').map((e) => e.textContent)).toEqual(["web"]);
    await click($(m.root, '[data-testid="phone-layout-pill"]'));
    expect($(m.root, ".sheet")!.textContent).toContain("Reset to PC layout?");
  });

  it("Restore in the minimized sheet writes a restore change on the phone", async () => {
    const m = await screen();
    await click($(m.root, ".more-row"));
    await click(byText(m.root, "button", "Restore"));
    expect(m.services.store.layout.ops("vps")).toEqual([{ kind: "restore", target: "c", of: "space" }]);
  });

  it("the Spaces menu has Reset; an agent row's actions open the agent sheet from Spaces", async () => {
    const m = await screen();
    await click($(m.root, '[aria-label="Spaces menu"]'));
    expect(byText(m.root, "button", "Reset to PC layout")).not.toBeNull();
    closeAllSheets();
    await click($(m.root, ".arow .more"));
    expect($(m.root, ".sheet .as-title")).not.toBeNull();
  });

  it("App mounts the opened-recorder", async () => {
    const env = makeServices({ vps: {} });
    const m = await mount(env.services, <App services={env.services} createView={(() => undefined) as any} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    expect(m.root).toBeTruthy();
  });
});
