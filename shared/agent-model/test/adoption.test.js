import { describe, expect, test } from "bun:test";
import { LABELS, adoptionLabels, freshSpaces, isFresh, newAdoptionId, seenFresh } from "../adoption.js";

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
