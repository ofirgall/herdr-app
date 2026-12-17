// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { ArrangeScreen } from "../../src/ui/screens/Arrange";
import { SettingsScreen } from "../../src/ui/screens/Settings";
import { openResetSheet } from "../../src/ui/sheets/ResetSheet";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { closeAllSheets(); for (const f of cleanup.splice(0)) await f(); });

const sp = (id: string, name: string) => ({ id, name, folder: `/home/me/${name}`, tabs: [] });
const layout = { spaces: [sp("a", "alpha"), sp("b", "beta"), sp("c", "gamma")] };
const space_meta = { v: 1, spaces: { a: { group: "g1" }, b: { group: "g1" } }, groups: [{ id: "g1", name: "work", machine: null }] };

async function setup(storageOps?: object) {
  const env = makeServices({
    vps: { doc: layout, setup: (peer) => { peer.on("doc.get", (p: any) => ({ value: p.name === "herdr.space-meta" ? space_meta : layout, version: 1 })); } },
  });
  if (storageOps) for (const [scope, ops] of Object.entries(storageOps)) for (const op of ops as any[]) env.store.layout.add(scope, op);
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  await until(() => env.services.machines.list()[0]!.state.meta[""] !== undefined, "meta");
  cleanup.push(() => env.services.machines.dispose());
  return env;
}

const Host = () => <>{sheets.value.at(-1) ?? null}</>;
const names = (root: HTMLElement) => $$(root, ".arow").map((r) => `${r.classList.contains("group") ? "#" : r.classList.contains("machine") ? "@" : ""}${r.querySelector(".name")?.textContent}`);

/** jsdom has no layout: every row is 50px tall, in order. */
function stubRects(root: HTMLElement) {
  $$(root, "[data-row-key]").forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: i * 50, bottom: i * 50 + 50, height: 50, left: 0, right: 300, width: 300, x: 0, y: i * 50, toJSON() {} }) as DOMRect;
  });
}
const ptr = (el: Element, type: string, y: number) => act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY: y })); });

describe("Arrange", () => {
  it("lists machine, groups and spaces; dragging a grip onto a group stores setGroup, and Done leaves", async () => {
    const env = await setup();
    const m = await mount(env.services, <ArrangeScreen />);
    cleanup.push(m.unmount);
    expect(names(m.root)).toEqual(["@vps", "#work", "alpha", "beta", "#Ungrouped", "gamma"]);
    expect(m.root.textContent).toContain("Changes here stay on this phone");
    stubRects(m.root);
    const grip = $(m.root, '[aria-label="Move gamma"]')!;
    await ptr(grip, "pointerdown", 275);
    await ptr(grip, "pointermove", 55); // over the "work" header
    await ptr(grip, "pointerup", 55);
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "setGroup", space: "c", group: "g1" }, { kind: "move", space: "c", after: null }]);
    await until(() => names(m.root).join() === "@vps,#work,gamma,alpha,beta,#Ungrouped");
    expect(byText(m.root, "a", "Done")!.getAttribute("href")).toBe("#/spaces");
  });

  it("reordering within a group stores a move; and moving it after alpha replaces the change", async () => {
    const env = await setup();
    const m = await mount(env.services, <ArrangeScreen />);
    cleanup.push(m.unmount);
    stubRects(m.root);
    const grip = $(m.root, '[aria-label="Move beta"]')!;
    await ptr(grip, "pointerdown", 175);
    await ptr(grip, "pointerup", 105); // upper half of alpha
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "move", space: "b", after: null }]);
    await until(() => names(m.root).join() === "@vps,#work,beta,alpha,#Ungrouped,gamma");
    // back under alpha: the computer's order again, nothing left to store beyond the move op replaced
    stubRects(m.root);
    const back = $(m.root, '[aria-label="Move beta"]')!;
    await ptr(back, "pointerdown", 75);
    await ptr(back, "pointerup", 190); // lower half of alpha
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "move", space: "b", after: "a" }]);
  });

  it("pin and hide toggles store changes and remove them again; new group asks for a name", async () => {
    const env = await setup();
    const m = await mount(env.services, <><ArrangeScreen /><Host /></>);
    cleanup.push(m.unmount);
    await click($(m.root, '[aria-label="Pin gamma"]'));
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "pin", space: "c" }]);
    await click($(m.root, '[aria-label="Unpin gamma"]'));
    expect(env.store.layout.count("vps")).toBe(0);
    await click($(m.root, '[aria-label="Hide beta on this phone"]'));
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "minimize", target: "b", of: "space" }]);
    await click(byText(m.root, "button", "New group on this phone"));
    await click(byText(document.body, "button", "Add"));
    expect(document.body.textContent).toContain("Type a name.");
    await typeInto($(document.body, 'input[aria-label="Group name"]'), "mine");
    await click(byText(document.body, "button", "Add"));
    const made = env.store.layout.ops("vps").find((o) => o.kind === "newGroup") as any;
    expect(made).toMatchObject({ name: "mine", after: "g1" });
    expect(made.id.startsWith("p:")).toBe(true);
    await until(() => names(m.root).includes("#mine"));
    expect(byText(m.root, ".phone-mark", "phone")).toBeTruthy();
  });

  it("renames and deletes a computer group on the phone only", async () => {
    const env = await setup();
    const m = await mount(env.services, <><ArrangeScreen /><Host /></>);
    cleanup.push(m.unmount);
    await click($(m.root, '[aria-label="Group work options"]'));
    await click(byText(document.body, "button", "Rename"));
    await typeInto($(document.body, 'input[aria-label="Group name"]'), "job");
    await click(byText(document.body, "button", "Rename"));
    expect(env.store.layout.ops("vps")).toEqual([{ kind: "renameGroup", group: "g1", name: "job" }]);
    await click($(m.root, '[aria-label="Group job options"]'));
    await click(byText(document.body, "button", "Delete group"));
    expect(document.body.textContent).toContain("Delete group job?");
    await click(byText(document.body, "button", "Delete"));
    expect(env.store.layout.ops("vps").map((o) => o.kind)).toEqual(["renameGroup", "deleteGroup"]);
    await until(() => names(m.root).join() === "@vps,alpha,beta,gamma");
  });
});

describe("Reset sheet", () => {
  const ops = { vps: [{ kind: "setGroup", space: "c", group: "g1" }, { kind: "pin", space: "a" }, { kind: "minimize", target: "b", of: "space" }] };

  it("lists each change in words; Undo removes only that one; Reset all drops the rest", async () => {
    const env = await setup(ops);
    const m = await mount(env.services, <Host />);
    cleanup.push(m.unmount);
    await act(() => { openResetSheet(); });
    const lines = () => $$(document.body, ".reset-item .reset-text").map((e) => e.textContent);
    expect(lines()).toEqual(["gamma: in group work", "alpha: pinned", "beta: minimized"]);
    await click($(document.body, '[aria-label="Undo alpha: pinned"]'));
    expect(lines()).toEqual(["gamma: in group work", "beta: minimized"]);
    expect(env.store.layout.total()).toBe(2);
    await click(byText(document.body, "button", "Reset all"));
    expect(env.store.layout.total()).toBe(0);
    expect($(document.body, ".reset-list")).toBeNull();
  });

  it("Settings shows the count and opens the same sheet", async () => {
    const env = await setup(ops);
    const m = await mount(env.services, <><SettingsScreen /><Host /></>);
    cleanup.push(m.unmount);
    expect($(m.root, '[data-testid="phone-layout-count"]')!.textContent).toBe("3");
    await click(byText(m.root, "button", /Reset to PC layout/));
    expect(document.body.textContent).toContain("Reset to PC layout?");
  });
});
