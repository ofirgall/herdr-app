// @vitest-environment jsdom
/** The space, tab, group and machine sheets: facts first, then actions; every change stays on the phone. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnreachableError } from "../../src/core";
import { PhoneLayoutStore } from "../../src/layout-overrides/store";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { openSpaceSheet } from "../../src/ui/sheets/SpaceSheet";
import { openTabSheet } from "../../src/ui/sheets/TabSheet";
import { openGroupSheet } from "../../src/ui/sheets/GroupSheet";
import { openMachineSheet } from "../../src/ui/sheets/MachineSheet";
import { act } from "preact/test-utils";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { config, makeServices, until, type MachineScript } from "./setup";

let cleanup: (() => unknown)[] = [];
let store: PhoneLayoutStore;
beforeEach(() => { location.hash = "#/"; });
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); });

const term = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const tab = (id: string, name: string, ...children: unknown[]) => ({ id, name, root: { id: `r-${id}`, type: "row", children } });
const layout = {
  spaces: [
    { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [
      tab("c1", "agent", term("p1", "t1")),
      tab("c2", "logs", term("p2", "t2"), { id: "w1", type: "block", content: { mod: "@web", props: { url: "http://127.0.0.1:5174/" } } }),
      tab("c3", "", { id: "w2", type: "block", content: { mod: "@web", props: { url: "https://docs.example.com/guide" } } }),
    ] },
    { id: "s-wt", name: "api-fix", folder: "/home/me/code/api-fix", tabs: [tab("d1", "work", term("p3", "t3"))] },
    { id: "s-web", name: "site", folder: "/home/me/code/site", tabs: [] },
    { id: "s-old", name: "old", folder: "/home/me/old", tabs: [] },
  ],
};
const meta = {
  v: 1,
  groups: [{ id: "g-work", name: "work" }, { id: "g-play", name: "play" }],
  spaces: {
    "s-api": { group: "g-work", links: { ticket: "https://tracker.example/1" } },
    "s-wt": { parent: "s-api" },
    "s-web": { group: "g-play" },
    "s-old": { minimized: true },
  },
};
const records = [
  { address: "t1", state: "live", title: "fix tests", status: { state: "blocked", app: "claude" }, turn: 1, labels: { "herdr.seen": "0" } },
  { address: "t2", state: "live", title: "tail", argv: ["tail"], labels: { "herdr.watch": "1" } },
  { address: "t3", state: "live", title: "build", status: { state: "working", app: "claude" }, turn: 1, labels: { "herdr.seen": "0" } },
];

const script = (): MachineScript => ({
  terminals: records,
  setup: (peer) => {
    peer.on("doc.get", (p: any) => ({ value: p.on ? null : p.name === "herdr-app" ? layout : p.name === "herdr.space-meta" ? meta : null, version: 1 }));
  },
});

function Stack() { return <>{sheets.value.at(-1)}</>; }

async function env(machines: Record<string, MachineScript> = { vps: script() }, configs = [config("vps", { name: "mbp", source: "host", hostComputer: "mbp" })]) {
  const s = makeServices(machines, { configs });
  store = s.store.layout;
  cleanup.push(() => s.services.machines.dispose());
  await until(() => s.services.machines.list().every((x) => x.state.status.kind === "connected"), "connected");
  const m = await mount(s.services, <Stack />);
  cleanup.push(m.unmount);
  return { ...s, ...m };
}
const show = (fn: () => void) => act(() => { fn(); });
const texts = (root: ParentNode, sel: string) => $$(root, sel).map((e) => e.textContent?.trim());

describe("space sheet", () => {
  it("facts: name, group, status pills, watching, tabs without an agent, links, where", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-api" }));
    expect($(e.root, ".sp-head h2")!.textContent).toBe("api");
    expect($(e.root, ".sp-note")!.textContent).toContain("work");
    const pills = texts(e.root, ".sp-pill");
    expect(pills).toContain("1 blocked");
    expect(pills).toContain("1 working"); // the worktree's agent counts under its space
    expect(pills).toContain("watching 1 command");
    // every tab (agent tabs too), numbered, each with a program icon
    expect(texts(e.root, '[aria-label="Tabs"] .sp-line .sp-num')).toEqual(["1", "2", "3"]);
    expect(texts(e.root, '[aria-label="Tabs"] .sp-main b')).toEqual(["agent", "logs", "docs.example.com"]);
    expect($$(e.root, '[aria-label="Tabs"] .sp-line .pi').map((i) => i.getAttribute("aria-label"))).toEqual(["claude", "tail", "web"]);
    expect($$(e.root, '[aria-label="Tabs"] .sp-line.focused').length).toBe(0); // nobody reports a focused agent here
    // not folded: the tree lists the agents, so no Agents block
    expect($(e.root, '[aria-label="Agents"]')).toBeNull();
    expect(texts(e.root, ".sp-link")).toEqual(["ticket"]);
    expect(texts(e.root, ".sp-where .sp-k")).toEqual(["folder", "machine"]);
    await click(byText(e.root, ".copyable", "/home/me/code/api"));
    expect(e.clipboard.writeText).toHaveBeenCalledWith("/home/me/code/api");
    await click($(e.root, ".sp-head .copyable"));
    expect(e.clipboard.writeText).toHaveBeenCalledWith("api");
  });

  it("a worktree says what it is a worktree of", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-wt" }));
    expect($(e.root, ".sp-note")!.textContent).toContain("worktree of api");
  });

  it("folded: the agents are listed, up to 6, then +N more", async () => {
    const many = { ...layout, spaces: [{ id: "s-big", name: "big", folder: "/x", tabs: Array.from({ length: 8 }, (_, i) => tab(`b${i}`, `agent ${i}`, term(`q${i}`, `a${i}`))) }] };
    const recs = Array.from({ length: 8 }, (_, i) => ({ address: `a${i}`, state: "live", title: "", status: { state: "working", app: "claude" }, turn: 1, labels: { "herdr.seen": "0" } }));
    const e = await env({ vps: { terminals: recs, setup: (p) => { p.on("doc.get", (q: any) => ({ value: q.name === "herdr-app" ? many : null, version: 1 })); } } });
    store.setFolded("vps", "s:s-big", true);
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-big" }));
    expect($$(e.root, '[aria-label="Agents"] .sp-line').length).toBe(6);
    expect($(e.root, '[aria-label="Agents"] .sp-more')!.textContent).toBe("+2 more");
  });

  it("offers New agent, Arrange, Minimize and Move to group; Rename, Close and Remove worktree are not offered", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-api" }));
    const items = texts(e.root, ".sp-actions .btn, .sp-actions .menu-item");
    expect(items).toEqual(["New agent", "Arrange on this phone", "Minimize on this phone", "Move to group · work"]);
    for (const w of ["Rename", "Close", "Remove worktree"]) expect(byText(e.root, "button", new RegExp(w))).toBeNull();
  });

  it("Minimize on this phone writes a phone change only; a computer-minimized space offers Restore", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-api" }));
    await click(byText(e.root, "button", "Minimize on this phone"));
    expect(store.ops("vps")).toEqual([{ kind: "minimize", target: "s-api", of: "space" }]);
    expect(sheets.value.length).toBe(0);
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-old" }));
    await click(byText(e.root, "button", "Restore"));
    expect(store.ops("vps").at(-1)).toEqual({ kind: "restore", target: "s-old", of: "space" });
  });

  it("Move to group lists the computer's groups and Ungrouped and writes setGroup, on the phone only", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-api" }));
    await click(byText(e.root, "button", /Move to group/));
    expect(texts(e.root, ".menu-item")).toEqual(["work", "play", "Ungrouped", "New group…"]);
    expect($(e.root, '[aria-current="true"]')!.textContent).toContain("work");
    await click(byText(e.root, "button", "play"));
    expect(store.ops("vps")).toEqual([{ kind: "setGroup", space: "s-api", group: "g-play" }]);
    expect(sheets.value.length).toBe(0);
  });

  it("a worktree moves with its family: the change names the family's top space", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-wt" }));
    await click(byText(e.root, "button", /Move to group/));
    await click(byText(e.root, "button", "Ungrouped"));
    expect(store.ops("vps")).toEqual([{ kind: "setGroup", space: "s-api", group: null }]);
  });

  it("New group… needs a name, then makes a phone group and puts the space in it", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-web" }));
    await click(byText(e.root, "button", /Move to group/));
    await click(byText(e.root, "button", "New group…"));
    await click(byText(e.root, "button", "OK"));
    expect($(e.root, '[role="alert"]')!.textContent).toBe("Type a name.");
    expect(store.ops("vps")).toEqual([]);
    await typeInto($(e.root, "input"), "  later ");
    await click(byText(e.root, "button", "OK"));
    const ops = store.ops("vps");
    expect(ops.map((o) => o.kind)).toEqual(["newGroup", "setGroup"]);
    expect(ops[0]).toMatchObject({ kind: "newGroup", name: "later" });
    expect(ops[1]).toMatchObject({ kind: "setGroup", space: "s-web", group: (ops[0] as any).id });
    expect(sheets.value.length).toBe(0);
  });

  it("a space that is gone says so", async () => {
    const e = await env();
    await show(() => openSpaceSheet({ machineId: "vps", spaceId: "s-nope" }));
    expect(e.root.textContent).toContain("This space is gone");
  });
});

describe("tab sheet", () => {
  const withZoom = {
    spaces: [{ id: "s1", name: "one", folder: "/work/one", tabs: [
      { id: "c1", name: "main", zoomed: "p1", root: { id: "r", type: "row", children: [term("p1", "t1"), { ...term("p2", "t2"), hidden: true }] } },
      { id: "c2", name: "grp", zoomed: "g", root: { id: "r2", type: "row", children: [{ id: "g", type: "column", children: [term("p3", "t3")] }] } },
    ] }],
  };
  const sc = (): MachineScript => ({
    terminals: [{ address: "t1", state: "live", title: "one", argv: ["bash"] }, { address: "t2", state: "live", title: "npm run dev", argv: ["npm", "run", "dev"] }],
    setup: (p) => {
      p.on("doc.get", (q: any) => ({ value: q.name === "herdr-app" ? withZoom : null, version: 1 }));
      p.on("terminal.run", () => ({ address: "t9" }));
    },
  });

  it("number, name, panes, zoom and minimized names", async () => {
    const e = await env({ vps: sc() });
    await show(() => openTabSheet({ machineId: "vps", spaceId: "s1", tabId: "c1" }));
    expect($(e.root, "h2")!.textContent).toBe("1 · main");
    expect($(e.root, ".sp-facts")!.textContent).toBe("2 panes" + "pane zoomed" + "minimized: npm run dev");
    await show(() => openTabSheet({ machineId: "vps", spaceId: "s1", tabId: "c2" }));
    expect($(e.root, ".sp-facts")!.textContent).toContain("group zoomed");
    expect(byText(e.root, "button", "Rename")).toBeNull();
  });

  it("New tab here starts the default shell in the space's folder with a fresh tab id, then opens it", async () => {
    const e = await env({ vps: sc() });
    await show(() => openTabSheet({ machineId: "vps", spaceId: "s1", tabId: "c1" }));
    await click(byText(e.root, "button", "New tab here"));
    await until(() => location.hash === "#/t/vps/t9", "the new terminal");
    const call = e.peers.get("vps")!.calls.find((c) => c.method === "terminal.run")!.params;
    expect(call.cwd).toBe("/work/one");
    expect(call.keep).toBe(true);
    expect(call.labels["herdr.space"]).toBe("s1");
    expect(call.labels["herdr.tab"]).toMatch(/^m/);
    expect(call.labels["herdr.tab"]).not.toBe("c1");
    expect(call.labels["herdr.placed"]).toBeUndefined();
    expect(sheets.value.length).toBe(0);
  });
});

describe("group sheet", () => {
  it("header: name, machine, counts, pills; fold, rename, minimize and delete act on the phone", async () => {
    const e = await env();
    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-work" }));
    expect($(e.root, "h2")!.textContent).toBe("work");
    expect(e.root.textContent).toContain("mbp");
    expect($(e.root, ".sp-facts")!.textContent).toBe("2 spaces · 2 agents");
    expect(texts(e.root, ".sp-pill")).toEqual(["1 blocked", "1 working"]);
    expect(texts(e.root, ".menu-item")).toEqual(["Fold", "Move down", "New group", "Rename", "Minimize", "Delete"]);

    await click(byText(e.root, "button", "Fold"));
    expect(store.folds("vps")).toEqual({ "g:m:vps:g-work": true });
    expect(store.ops("vps")).toEqual([]);

    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-work" }));
    await click(byText(e.root, "button", "Unfold"));
    expect(store.folds("vps")).toEqual({});

    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-work" }));
    await click(byText(e.root, "button", "Move down"));
    expect(store.ops("vps")).toEqual([{ kind: "moveGroup", group: "g-work", after: "g-play" }]);

    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-play" }));
    await click(byText(e.root, "button", "Minimize"));
    expect(store.ops("vps").at(-1)).toEqual({ kind: "minimize", target: "g-play", of: "group" });
  });

  it("Rename uses the name sheet: an empty name is refused with 'Type a name.'", async () => {
    const e = await env();
    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-play" }));
    await click(byText(e.root, "button", "Rename"));
    expect(($(e.root, "input") as HTMLInputElement).value).toBe("play");
    await typeInto($(e.root, "input"), "   ");
    await click(byText(e.root, "button", "Rename"));
    expect($(e.root, '[role="alert"]')!.textContent).toBe("Type a name.");
    expect(store.ops("vps")).toEqual([]);
    await typeInto($(e.root, "input"), "fun");
    await click(byText(e.root, "button", "Rename"));
    expect(store.ops("vps")).toEqual([{ kind: "renameGroup", group: "g-play", name: "fun" }]);
  });

  it("Delete confirms with the spaces going to Ungrouped, and Cancel changes nothing", async () => {
    const e = await env();
    await show(() => openGroupSheet({ machineId: "vps", groupId: "g-work" }));
    await click(byText(e.root, "button", "Delete"));
    expect($(e.root, '[role="alertdialog"]')!.textContent).toContain("Delete group work? Its 2 spaces go to Ungrouped. Nothing is closed.");
    await click(byText(e.root, "button", "Cancel"));
    expect(store.ops("vps")).toEqual([]);
    await click(byText(e.root, "button", "Delete"));
    await click(byText(e.root, "button", "Delete"));
    expect(store.ops("vps")).toEqual([{ kind: "deleteGroup", group: "g-work" }]);
  });

  it("Ungrouped offers New group only, and New group lands after the last group", async () => {
    const e = await env();
    await show(() => openGroupSheet({ machineId: "vps", groupId: "" }));
    expect(texts(e.root, ".menu-item")).toEqual(["New group"]);
    await click(byText(e.root, "button", "New group"));
    await typeInto($(e.root, "input"), "ideas");
    await click(byText(e.root, "button", "OK"));
    expect(store.ops("vps")).toMatchObject([{ kind: "newGroup", name: "ideas", after: "g-play" }]);
  });
});

describe("machine sheet", () => {
  it("name, where it is, state and version, counts; fold and Open in Machines; no Retry while connected", async () => {
    const e = await env();
    await show(() => openMachineSheet({ machineId: "vps" }));
    expect($(e.root, "h2")!.textContent).toBe("mbp");
    expect(e.root.textContent).toContain("This computer");
    expect(e.root.textContent).toContain("Connected · core v0.1.12");
    expect(e.root.textContent).toContain("4 spaces · 2 agents · 1 blocked");
    expect(texts(e.root, ".menu-item")).toEqual(["Fold", "Open in Machines"]);
    await click(byText(e.root, "button", "Open in Machines"));
    expect(location.hash).toBe("#/machines");
    await show(() => openMachineSheet({ machineId: "vps" }));
    await click(byText(e.root, "button", "Fold"));
    expect(store.folds("vps")).toEqual({ "m:vps": true });
  });

  it("Retry connects again when the machine is not connected", async () => {
    let opens = 0;
    const s = makeServices({ nas: {} }, {
      configs: [config("nas")],
      open: async () => { opens++; throw new UnreachableError("no route"); },
    });
    cleanup.push(() => s.services.machines.dispose());
    await until(() => opens >= 1 && s.services.machines.get("nas")!.state.status.kind === "unreachable", "unreachable");
    const m = await mount(s.services, <Stack />);
    cleanup.push(m.unmount);
    await show(() => openMachineSheet({ machineId: "nas" }));
    expect(m.root.textContent).toContain("Unreachable");
    const before = opens;
    await click(byText(m.root, "button", "Retry"));
    await until(() => opens > before, "a new attempt");
  });
});
