// @vitest-environment jsdom
import { h } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { MachineStore } from "../../src/core";
import { openedTarget } from "../../src/ui/opened";
import { SearchScreen } from "../../src/ui/screens/Search";
import { useTree } from "../../src/ui/use-tree";
import { $, $$, byText, mount, typeInto } from "./render";
import { MemoryStorage, agentRecord, config, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });

const layout = {
  spaces: [
    { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [{ id: "c1", name: "work", root: { id: "p1", type: "block", content: { terminal: "t1" } } }] },
    { id: "s-site", name: "site", folder: "/home/me/code/site", tabs: [{ id: "c2", name: "preview", root: { id: "b", type: "block", content: { mod: "@web", props: { url: "http://127.0.0.1:5174/d" } } } }] },
  ],
};

async function env(terminals: unknown[] = [agentRecord("t1", "blocked", { turn: 1, title: "fix pairing race" })]) {
  const e = makeServices({ vps: { doc: layout, terminals } });
  await until(() => e.services.machines.list().every((s) => s.state.status.kind === "connected" && s.state.layout.spaces.length > 0), "connected");
  cleanup.push(() => e.services.machines.dispose());
  return e;
}

describe("Search: Open now", () => {
  it("finds an agent by title and goes to its terminal; a web pane by port; counts results", async () => {
    const e = await env();
    const m = await mount(e.services, <SearchScreen />);
    cleanup.push(m.unmount);
    expect($(m.root, ".empty")!.textContent).toContain("Find something that is open");
    await typeInto($(m.root, "input.find"), "pairing");
    const rows = $$(m.root, ".result");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector(".kind")!.textContent).toBe("agent");
    expect(rows[0]!.getAttribute("href")).toBe("#/t/vps/t1");
    expect(rows[0]!.querySelector(".mark")!.classList.contains("needs-you")).toBe(true);
    expect(byText(m.root, ".seg-item", "Open now · 1")).toBeTruthy();
    expect(byText(m.root, ".seg-item", "Past chats")!.hasAttribute("disabled")).toBe(true);
    await typeInto($(m.root, "input.find"), "5174");
    expect($$(m.root, ".result").map((r) => [r.querySelector(".kind")!.textContent, r.getAttribute("href")])).toEqual([["web", "#/w/vps/b"]]);
    await typeInto($(m.root, "input.find"), "code/site");
    expect($(m.root, ".result .kind")!.textContent).toBe("space");
    expect($(m.root, ".result")!.getAttribute("href")).toBe("#/space/vps/s-site");
    await typeInto($(m.root, "input.find"), "zzz");
    expect(m.root.textContent).toContain("Nothing matches.");
  });
});

describe("opened on this phone", () => {
  const fresh = { ...agentRecord("t1", "idle"), labels: { "herdr.seen": "0", "herdr.fresh": "phone" } };

  it("a new space is recorded when its Space screen or terminal is opened, in its machine's scope", async () => {
    const e = await env([fresh]);
    const s = e.services.machines;
    expect(openedTarget({ name: "space", machineId: "vps", spaceId: "s-api" }, s)).toEqual({ scope: "vps", spaceId: "s-api" });
    expect(openedTarget({ name: "terminal", machineId: "vps", address: "t1" }, s)).toEqual({ scope: "vps", spaceId: "s-api" });
    expect(openedTarget({ name: "space", machineId: "vps", spaceId: "s-site" }, s)).toBeNull();
    expect(openedTarget({ name: "spaces" }, s)).toBeNull();
  });

  it("a space the computer does not mark new is not recorded", async () => {
    const e = await env();
    expect(openedTarget({ name: "space", machineId: "vps", spaceId: "s-api" }, e.services.machines)).toBeNull();
  });

  it("the tree shows the card as new until it is opened here", async () => {
    const e = await env([{ ...fresh, labels: { ...fresh.labels, "herdr.space": "s-api" } }]);
    let tree: ReturnType<typeof useTree> | undefined;
    const Probe = () => { tree = useTree(e.services.machines.list(), { layout: e.store.layout }); return null; };
    const m = await mount(e.services, h(Probe, {}));
    cleanup.push(m.unmount);
    const api = () => (tree!.machines[0]!.children as any[]).find((c) => c.id === "s-api");
    expect(api().fresh).toBe(true);
    await act(() => { e.store.layout.markOpened("vps", "s-api"); });
    expect(api().fresh).toBeUndefined();
  });
});

describe("pruning and forgetting", () => {
  it("useTree removes changes whose space is gone once the layout was read", async () => {
    const e = await env();
    e.store.layout.add("vps", { kind: "pin", space: "gone" });
    e.store.layout.add("vps", { kind: "pin", space: "s-api" });
    let tree: ReturnType<typeof useTree> | undefined;
    const Probe = () => { tree = useTree(e.services.machines.list(), { layout: e.store.layout }); return null; };
    const m = await mount(e.services, h(Probe, {}));
    cleanup.push(m.unmount);
    expect(e.store.layout.ops("vps")).toEqual([{ kind: "pin", space: "s-api" }]);
    expect(tree!.pinned!.map((p) => p.id)).toEqual(["s-api"]);
  });

  it("forgetting or replacing machines deletes their phone changes", () => {
    const storage = new MemoryStorage();
    const store = new MachineStore(storage);
    store.add(config("a")); store.add(config("b")); store.add(config("c"));
    store.layout.add("a", { kind: "pin", space: "x" });
    store.layout.add("b>mb", { kind: "pin", space: "y" });
    store.layout.add("c", { kind: "pin", space: "z" });
    store.remove("a");
    expect(store.layout.scopes().sort()).toEqual(["b>mb", "c"]);
    store.replace([config("c")]);
    expect(store.layout.scopes()).toEqual(["c"]);
    expect(new MachineStore(storage).layout.ops("c")).toHaveLength(1);
  });
});
