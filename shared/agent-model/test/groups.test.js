import { describe, expect, test } from "bun:test";
import * as g from "../groups.js";
import * as sm from "../space-meta.js";

describe("groups.js is the one implementation behind space-meta.js", () => {
  test("space-meta re-exports the same functions", () => {
    for (const n of ["groupsOf", "rootOf", "familyOf", "newGroupId", "withGroup", "withFamilyGroup", "withNewGroup", "withRenamedGroup", "withoutGroup", "withGroupMinimized", "withGroupOrder"]) {
      expect(sm[n]).toBe(g[n]);
    }
  });
});

describe("parameterised by the entries key", () => {
  test("withGroup and withoutGroup work on `chats`", () => {
    let v = g.withNewGroup({ v: 1 }, { id: "g-1", name: "Auth" }, "chats");
    expect(v.groups).toEqual([{ id: "g-1", name: "Auth" }]);
    v = g.withGroup(v, ["claude:a", "claude:b"], "g-1", "chats");
    expect(v.chats).toEqual({ "claude:a": { group: "g-1" }, "claude:b": { group: "g-1" } });
    expect(v.spaces).toBeUndefined();
    v = g.withoutGroup(v, "g-1", "chats");
    expect(v.groups).toEqual([]);
    expect(v.chats).toEqual({});
  });
  test("the spaces default is unchanged and keeps `machine`", () => {
    const v = g.withNewGroup(null, { id: "g-1", name: "x" });
    expect(v.groups).toEqual([{ id: "g-1", name: "x", machine: null, minimized: false }]);
  });
  test("other fields of an entry are kept", () => {
    const v = g.withGroup({ v: 1, chats: { "claude:a": { title: "T", future: 1 } } }, ["claude:a"], "g-1", "chats");
    expect(v.chats["claude:a"]).toEqual({ title: "T", future: 1, group: "g-1" });
  });
});

describe("withGroupOrder", () => {
  const v = { v: 1, groups: [{ id: "g-1", name: "A", minimized: true }, { id: "g-2", name: "B" }, { id: "g-3", name: "C" }] };
  test("listed groups first, the rest after in old order, fields kept", () => {
    expect(g.withGroupOrder(v, ["g-3", "g-1"]).groups.map((x) => x.id)).toEqual(["g-3", "g-1", "g-2"]);
    expect(g.withGroupOrder(v, ["g-1"]).groups[0]).toEqual({ id: "g-1", name: "A", minimized: true });
  });
  test("unknown ids skipped, {id,name} adds a group", () => {
    expect(g.withGroupOrder(v, ["nope"]).groups.map((x) => x.id)).toEqual(["g-1", "g-2", "g-3"]);
    expect(g.withGroupOrder(v, [{ id: "repo:/x/drift", name: "drift" }, "g-2"]).groups.map((x) => x.id)).toEqual(["repo:/x/drift", "g-2", "g-1", "g-3"]);
  });
});
