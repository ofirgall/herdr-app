import { describe, expect, test } from "bun:test";
import { LABELS, adoptionLabels, adoptionNesting, freshSpaces, isFresh, newAdoptionId, pendingSpaces, seenFresh } from "../adoption.js";

describe("LABELS", () => {
  test("names", () => {
    expect(LABELS).toEqual({
      space: "herdr.space",
      tab: "herdr.tab",
      spaceName: "herdr.space.name",
      tabName: "herdr.tab.name",
      parent: "herdr.space.parent",
      fresh: "herdr.fresh",
    });
  });
});

describe("newAdoptionId", () => {
  test("form m<base36 ms><4 random>, never adopt:", () => {
    const id = newAdoptionId(1750000000000, () => 0.5);
    expect(id).toMatch(/^m[0-9a-z]+[0-9a-z]{4}$/);
    expect(id.startsWith("m" + (1750000000000).toString(36))).toBe(true);
    expect(id.startsWith("adopt:")).toBe(false);
  });
  test("two ids in one millisecond differ, even with the same random", () => {
    const a = newAdoptionId(5, () => 0.25);
    const b = newAdoptionId(5, () => 0.25);
    expect(a).not.toBe(b);
  });
  test("defaults work", () => {
    expect(newAdoptionId()).toMatch(/^m[0-9a-z]{5,}$/);
  });
  test("random at the edges stays 4 characters", () => {
    expect(newAdoptionId(1, () => 0)).toBe("m1" + "0000");
    expect(newAdoptionId(1, () => 0.9999999)).toMatch(/^m1[0-9a-z]{4}$/);
  });
});

describe("adoptionLabels", () => {
  test("only the space is required", () => {
    expect(adoptionLabels({ space: "m1" })).toEqual({ "herdr.space": "m1" });
  });
  test("every field", () => {
    expect(adoptionLabels({ space: "s", tab: "t", spaceName: "Work", tabName: "main", parent: "p", fresh: "phone" })).toEqual({
      "herdr.space": "s",
      "herdr.tab": "t",
      "herdr.space.name": "Work",
      "herdr.tab.name": "main",
      "herdr.space.parent": "p",
      "herdr.fresh": "phone",
    });
  });
  test("empty optional names are left out", () => {
    const l = adoptionLabels({ space: "s", tab: "", spaceName: "", tabName: "", parent: "", fresh: "" });
    expect(l).toEqual({ "herdr.space": "s" });
  });
  test("herdr.placed is never in the map", () => {
    expect("herdr.placed" in adoptionLabels({ space: "s", tab: "t", fresh: "phone" })).toBe(false);
  });
  test("fresh: phone gives herdr.fresh=phone", () => {
    expect(adoptionLabels({ space: "s", fresh: "phone" })["herdr.fresh"]).toBe("phone");
  });
});

describe("isFresh", () => {
  test("non-empty only", () => {
    expect(isFresh({ "herdr.fresh": "phone" })).toBe(true);
    expect(isFresh({ "herdr.fresh": "" })).toBe(false);
    expect(isFresh({})).toBe(false);
    expect(isFresh(null)).toBe(false);
  });
});

describe("freshSpaces / seenFresh", () => {
  const terminals = [
    { id: "t1", labels: { "herdr.space": "m1", "herdr.fresh": "phone" } },
    { id: "t2", labels: { "herdr.space": "m1", "herdr.fresh": "phone" } },
    { id: "t3", labels: { "herdr.space": "m2", "herdr.fresh": "" } },
    { id: "t4", labels: { "herdr.fresh": "phone" } },
    { id: "t5", labels: {} },
    { id: "t7", machine: "vps", labels: { "herdr.space": "m9", "herdr.fresh": "phone" } },
    { id: "vps/t8", machine: "vps", labels: { "herdr.space": "m9", "herdr.fresh": "phone" } },
  ];
  test("an empty herdr.fresh is not fresh; a terminal without a space is skipped", () => {
    expect(Object.keys(freshSpaces(terminals)).sort()).toEqual(["m1", "vps/m9"]);
  });
  test("keys a remote terminal's space as <machine>/<id>, addresses as hc takes them", () => {
    const f = freshSpaces(terminals);
    expect(f["m1"]).toEqual(["t1", "t2"]);
    expect(f["vps/m9"]).toEqual(["vps/t7", "vps/t8"]);
  });
  test("an already-prefixed space label is not prefixed twice", () => {
    expect(Object.keys(freshSpaces([{ id: "t1", machine: "vps", labels: { "herdr.space": "vps/m9", "herdr.fresh": "phone" } }]))).toEqual(["vps/m9"]);
  });
  test("seenFresh gives the addresses only for the active space", () => {
    const f = freshSpaces(terminals);
    expect(seenFresh(f, "m1")).toEqual(["t1", "t2"]);
    expect(seenFresh(f, "vps/m9")).toEqual(["vps/t7", "vps/t8"]);
    expect(seenFresh(f, "m2")).toEqual([]);
    expect(seenFresh(f, "m9")).toEqual([]);
    expect(seenFresh(f, null)).toEqual([]);
    expect(seenFresh({}, "m1")).toEqual([]);
  });
  test("seenFresh returns a copy", () => {
    const f = freshSpaces(terminals);
    seenFresh(f, "m1").push("x");
    expect(f.m1).toEqual(["t1", "t2"]);
  });
  test("no terminals", () => {
    expect(freshSpaces([])).toEqual({});
  });
});

const term = (address, labels, extra = {}) => ({ address, labels, ...extra });
const spaces = [{ id: "s1", tabs: [{ id: "t1" }] }, { id: "w9", tabs: [{ id: "t9" }] }, { id: "mac/r1", machine: "mac", tabs: [] }, { id: "mac/w2", machine: "mac", tabs: [] }];

describe("adoptionNesting", () => {
  const ask = (labels, extra) => term("tm1", { "herdr.space": "w9", ...labels }, extra);
  test("a new entry for a space with no meta entry and an existing parent", () => {
    expect(adoptionNesting({ v: 1, spaces: {} }, spaces, [ask({ "herdr.space.parent": "s1" })])).toEqual([{ id: "w9", parent: "s1" }]);
    expect(adoptionNesting(null, spaces, [ask({ "herdr.space.parent": "s1" })])).toEqual([{ id: "w9", parent: "s1" }]);
  });
  test("none when an entry exists (root, another parent, anything)", () => {
    const t = [ask({ "herdr.space.parent": "s1" })];
    expect(adoptionNesting({ spaces: { w9: { root: true } } }, spaces, t)).toEqual([]);
    expect(adoptionNesting({ spaces: { w9: { parent: "mac/r1" } } }, spaces, t)).toEqual([]);
    expect(adoptionNesting({ spaces: { w9: { skip: true } } }, spaces, t)).toEqual([]);
  });
  test("none for a missing parent, itself, or a parent on another machine", () => {
    expect(adoptionNesting({}, spaces, [ask({ "herdr.space.parent": "gone" })])).toEqual([]);
    expect(adoptionNesting({}, spaces, [ask({ "herdr.space.parent": "w9" })])).toEqual([]);
    expect(adoptionNesting({}, spaces, [ask({ "herdr.space.parent": "r1" })])).toEqual([]);
  });
  test("none for a space that isn't there yet, or without the label", () => {
    expect(adoptionNesting({}, [spaces[0]], [ask({ "herdr.space.parent": "s1" })])).toEqual([]);
    expect(adoptionNesting({}, spaces, [ask({})])).toEqual([]);
    expect(adoptionNesting({}, spaces, [ask({ "herdr.space.parent": "" })])).toEqual([]);
  });
  test("only the space's first terminal counts", () => {
    const t = [ask({}), term("tm2", { "herdr.space": "w9", "herdr.space.parent": "s1" })];
    expect(adoptionNesting({}, spaces, t)).toEqual([]);
  });
  test("a remote space nests under a space of its machine, with machine ids", () => {
    const t = [term("mac/tm5", { "herdr.space": "w2", "herdr.space.parent": "r1" }, { machine: "mac" })];
    expect(adoptionNesting({}, spaces, t)).toEqual([{ id: "mac/w2", parent: "mac/r1" }]);
    const here = [term("mac/tm5", { "herdr.space": "w2", "herdr.space.parent": "s1" }, { machine: "mac" })];
    expect(adoptionNesting({}, spaces, here)).toEqual([]);
  });
  test("folder is the linked worktree the terminal stands in", () => {
    const checkouts = [{ path: "/r", main: true }, { path: "/r-w9", main: false }, { path: "/r-w9/deep", main: false }];
    const labels = { "herdr.space.parent": "s1" };
    expect(adoptionNesting({}, spaces, [ask(labels, { cwd: "/r-w9/src" })], checkouts)).toEqual([{ id: "w9", parent: "s1", folder: "/r-w9" }]);
    expect(adoptionNesting({}, spaces, [ask(labels, { foreground: { cwd: "/r-w9/deep/x" }, cwd: "/r" })], checkouts)).toEqual([{ id: "w9", parent: "s1", folder: "/r-w9/deep" }]);
    expect(adoptionNesting({}, spaces, [ask(labels, { cwd: "/r/sub" })], checkouts)).toEqual([{ id: "w9", parent: "s1" }]);
    expect(adoptionNesting({}, spaces, [ask(labels, { cwd: "/r-w90" })], checkouts)).toEqual([{ id: "w9", parent: "s1" }]);
  });
});

describe("pendingSpaces", () => {
  const layout = { spaces: [{ id: "s1", tabs: [{ id: "t1", panes: [{ terminal: "tm0" }] }] }] };
  test("an unknown space is made: named from the label, else unnamed with the folder", () => {
    const named = term("tm1", { "herdr.space": "n1", "herdr.space.name": "Work", "herdr.tab": "x1", "herdr.tab.name": "main" }, { cwd: "/p" });
    const bare = term("tm2", { "herdr.space": "n2" }, { cwd: "/q", foreground: { cwd: "/q/sub" } });
    expect(pendingSpaces(layout, [named, bare])).toEqual([
      { id: "n1", machine: null, exists: false, name: "Work", folder: "/p", tabs: [{ id: "x1", exists: false, name: "main", terminals: ["tm1"] }] },
      { id: "n2", machine: null, exists: false, name: null, folder: "/q/sub", tabs: [{ id: "adopt:tb:tm2", exists: false, name: null, terminals: ["tm2"] }] },
    ]);
  });
  test("names apply only where something is made, from the first terminal in address order", () => {
    const a = term("tmb", { "herdr.space": "n1", "herdr.space.name": "B", "herdr.tab": "x1", "herdr.tab.name": "B" });
    const b = term("tma", { "herdr.space": "n1", "herdr.space.name": "A", "herdr.tab": "x1", "herdr.tab.name": "A" });
    expect(pendingSpaces(layout, [a, b])).toEqual([
      { id: "n1", machine: null, exists: false, name: "A", folder: "", tabs: [{ id: "x1", exists: false, name: "A", terminals: ["tma", "tmb"] }] },
    ]);
  });
  test("a known space gets no name or folder; an unknown tab is a new unselected tab", () => {
    const t = term("tm1", { "herdr.space": "s1", "herdr.space.name": "Ignored", "herdr.tab": "x2", "herdr.tab.name": "fork" }, { cwd: "/p" });
    expect(pendingSpaces(layout, [t])).toEqual([
      { id: "s1", machine: null, exists: true, name: null, folder: "", tabs: [{ id: "x2", exists: false, name: "fork", terminals: ["tm1"] }] },
    ]);
  });
  test("a known tab means a split: no name", () => {
    const t = term("tm1", { "herdr.space": "s1", "herdr.tab": "t1", "herdr.tab.name": "nope" });
    expect(pendingSpaces(layout, [t])[0].tabs).toEqual([{ id: "t1", exists: true, name: null, terminals: ["tm1"] }]);
  });
  test("placed terminals, unlabeled terminals and empty labels are skipped", () => {
    const ts = [term("tm0", { "herdr.space": "s1" }), term("tm1", {}), term("tm2", { "herdr.space": "" }), term("tm3", null)];
    expect(pendingSpaces(layout, ts)).toEqual([]);
    expect(pendingSpaces({ spaces: [], panes: [{ terminal: "tm0" }] }, ts)).toEqual([]);
    expect(pendingSpaces(null, [])).toEqual([]);
  });
  test("an array of spaces is a layout; remote ids carry the machine", () => {
    const t = term("mac/tm7", { "herdr.space": "m1", "herdr.tab": "x1" }, { machine: "mac", cwd: "/r" });
    expect(pendingSpaces([], [t])).toEqual([
      { id: "mac/m1", machine: "mac", exists: false, name: null, folder: "/r", tabs: [{ id: "mac/x1", exists: false, name: null, terminals: ["mac/tm7"] }] },
    ]);
    const known = pendingSpaces([{ id: "mac/m1", machine: "mac", tabs: [{ id: "mac/x1" }] }], [t]);
    expect(known[0].exists).toBe(true);
    expect(known[0].tabs[0].exists).toBe(true);
  });
});
