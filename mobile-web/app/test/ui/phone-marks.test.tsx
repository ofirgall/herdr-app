// @vitest-environment jsdom
/** Task 5.5: the pill only with live changes, phone marks on phone groups and "+N more" rows, Restore. */
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); history.replaceState(null, "", "#/"); });

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const sp = (id: string, name: string, terminals: string[] = []) => ({
  id, name, folder: `/code/${name}`,
  tabs: terminals.length ? [{ id: `${id}-c`, name: "", root: { id: `${id}-r`, type: "row", children: terminals.map((t) => block(`${id}-${t}`, t)) } }] : [],
});
const doc = { spaces: [sp("a", "api", ["t1"]), sp("b", "web", ["t2"]), sp("c", "docs", ["t3"])] };

async function screen(meta: unknown) {
  const env = makeServices({
    vps: { terminals: [agentRecord("t1", "working"), agentRecord("t2", "working"), agentRecord("t3", "idle")], setup: (peer) => { peer.on("doc.get", (p: any) => ({ value: p.name === "herdr-app" ? doc : p.name === "herdr.space-meta" ? meta : null, version: 1 })); } },
  });
  await until(() => (env.services.machines.get("vps")?.state.layout.spaces.length ?? 0) > 0, "layout");
  const m = await mount(env.services, <><SpacesScreen /><SheetTop /></>);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  return { ...env, ...m };
}
const SheetTop = () => <>{sheets.value.at(-1)}</>;
const pill = (root: HTMLElement) => $(root, '[data-testid="phone-layout-pill"]');

describe("phone layout marks", () => {
  it("shows no pill and no phone mark with no changes", async () => {
    const m = await screen({ v: 1, spaces: {}, groups: [] });
    expect(pill(m.root)).toBeNull();
    expect($(m.root, ".phone-mark")).toBeNull();
    expect($(m.root, '[data-testid="pinned-section"]')).toBeNull();
  });

  it("the pill appears with a live change and goes when the last change is removed", async () => {
    const m = await screen({ v: 1, spaces: {}, groups: [] });
    await act(() => { m.store.layout.add("vps", { kind: "pin", space: "a" }); });
    expect(pill(m.root)!.textContent).toContain("Phone layout");
    await act(() => { m.store.layout.reset("vps"); });
    expect(pill(m.root)).toBeNull();
  });

  it("a group made on the phone carries the phone mark", async () => {
    const m = await screen({ v: 1, spaces: {}, groups: [] });
    await act(() => {
      m.store.layout.add("vps", { kind: "newGroup", id: "p:1", name: "mine", after: null });
      m.store.layout.add("vps", { kind: "setGroup", space: "b", group: "p:1" });
    });
    const head = $$(m.root, ".ghead, .group-head, [data-key]").find((e) => e.textContent?.includes("mine"));
    expect(head).toBeTruthy();
    expect(head!.querySelector(".phone-mark")).not.toBeNull();
    expect(pill(m.root)).not.toBeNull();
  });

  it("a space minimized on the phone folds into a +N more row with the phone mark; Restore brings it back", async () => {
    const m = await screen({ v: 1, spaces: {}, groups: [] });
    expect($(m.root, ".more-row")).toBeNull();
    await act(() => { m.store.layout.add("vps", { kind: "minimize", target: "c", of: "space" }); });
    expect($(m.root, ".more-row .phone-mark")).not.toBeNull();
    await click($(m.root, ".more-row"));
    await click(byText(m.root, "button", "Restore"));
    expect(m.store.layout.ops("vps")).toEqual([{ kind: "restore", target: "c", of: "space" }]);
    await until(() => !$(m.root, ".more-row"), "restored");
  });

  it("a space the computer minimized shows no phone mark (the computer did it)", async () => {
    const m = await screen({ v: 1, spaces: { c: { minimized: true } }, groups: [] });
    expect($(m.root, ".more-row")).not.toBeNull();
    expect($(m.root, ".more-row .phone-mark")).toBeNull();
    expect(pill(m.root)).toBeNull();
  });
});
