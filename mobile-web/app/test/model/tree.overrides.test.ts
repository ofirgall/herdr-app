import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { GroupNode, MoreNode, Overrides } from "../../src/model/tree-types";
import type { Op } from "../../src/layout-overrides/types";
import { agent, layoutOf, meta, names, session, space, spacesIn } from "./tree-fixtures";

const layout = layoutOf(space("a", "alpha", [["t1"]]), space("b", "beta"), space("c", "gamma"), space("d", "delta"));
const doc = meta({ a: { group: "g1" }, b: { group: "g1" }, d: { group: "g2" } }, [
  { id: "g1", name: "work", machine: null }, { id: "g2", name: "later", machine: null, minimized: true },
]);
const mk = (over: object = {}) => session({ layout, meta: doc, terminals: [agent("t1", "blocked")], ...over });
const ov = (...ops: Op[]): Overrides => ({ m1: ops });
const build = (ops: Op[], s = mk(), opts = {}) => buildTree({ sessions: [s] }, ov(...ops), {}, opts);
const group = (t: ReturnType<typeof build>, id: string | null) => t.machines[0]!.children.find((c) => c.kind === "group" && c.id === id) as GroupNode;
const inGroup = (g: GroupNode) => g.children.filter((c) => c.kind !== "more").map((c: any) => c.id);

describe("buildTree with phone changes", () => {
  it("without changes it is the computer's tree", () => {
    const t = build([]);
    expect(t.phoneChanges).toBe(0);
    expect(t.pinned).toBeUndefined();
    expect(inGroup(group(t, "g1"))).toEqual(["a", "b"]);
    expect(inGroup(group(t, null))).toEqual(["c"]);
    expect(t.machines[0]!.children.at(-1)).toMatchObject({ kind: "more", what: "groups" });
    expect(((t.machines[0]!.children.at(-1) as MoreNode).phone)).toBeUndefined();
  });

  it("reorders spaces and groups, regroups a space", () => {
    const t = build([
      { kind: "move", space: "b", after: null }, { kind: "setGroup", space: "c", group: "g1" }, { kind: "moveGroup", group: "g1", after: null },
    ]);
    expect(inGroup(group(t, "g1"))).toEqual(["b", "a", "c"]);
    expect(inGroup(group(t, null))).toEqual([]);
    expect(group(t, null).empty).toBe(true);
    expect(t.phoneChanges).toBe(3);
  });

  it("a worktree moves with its root", () => {
    const wt = layoutOf(space("a", "alpha"), space("a-wt", "alpha-wt"), space("c", "gamma"));
    const s = session({ layout: wt, meta: meta({ a: { group: "g1" }, "a-wt": { parent: "a" } }, [{ id: "g1", name: "work", machine: null }]) });
    const t = buildTree({ sessions: [s] }, ov({ kind: "setGroup", space: "a", group: null }));
    const un = t.machines[0]!.children.find((c) => c.kind === "group" && c.id === null) as GroupNode;
    expect(spacesIn(un).map((x) => x.id)).toEqual(["a", "a-wt", "c"]);
  });

  it("phone groups: marked, renamed and deleted computer groups", () => {
    const t = build([
      { kind: "newGroup", id: "p:1", name: "mine", after: "g1" }, { kind: "setGroup", space: "c", group: "p:1" },
      { kind: "renameGroup", group: "g1", name: "job" }, { kind: "deleteGroup", group: "g2" },
    ]);
    expect(group(t, "p:1")).toMatchObject({ name: "mine", phone: true });
    expect(inGroup(group(t, "p:1"))).toEqual(["c"]);
    expect(group(t, "g1")).toMatchObject({ name: "job" });
    expect(group(t, "g1").phone).toBeUndefined();
    // g2 is gone on the phone; its space shows under Ungrouped
    expect(group(t, "g2")).toBeUndefined();
    expect(inGroup(group(t, null))).toEqual(["d"]);
  });

  it("minimize puts a space under +N more with a phone mark; restore shows what the computer minimized", () => {
    const t = build([{ kind: "minimize", target: "b", of: "space" }, { kind: "restore", target: "g2", of: "group" }]);
    const more = group(t, "g1").children.at(-1) as MoreNode;
    expect(more).toMatchObject({ kind: "more", what: "spaces", phone: true });
    expect(more.items.map((i: any) => i.id)).toEqual(["b"]);
    expect(group(t, "g2")).toBeDefined();
    expect(t.machines[0]!.children.some((c) => c.kind === "more")).toBe(false);
  });

  it("the computer's own minimized group has no phone mark", () => {
    const t = build([{ kind: "minimize", target: "g2", of: "group" }]);
    expect((t.machines[0]!.children.at(-1) as MoreNode).phone).toBeUndefined();
  });

  it("pinned spaces leave their place for the pinned list; a flat tree keeps every space where it is", () => {
    const t = build([{ kind: "pin", space: "c" }, { kind: "pin", space: "a" }]);
    expect(t.pinned!.map((p) => p.id)).toEqual(["c", "a"]);
    expect(inGroup(group(t, "g1"))).toEqual(["b"]);
    expect(t.pinned![1]!.summary.blocked).toBe(1);
    expect(t.machines[0]!.summary.blocked).toBe(1);
    const flat = build([{ kind: "pin", space: "c" }, { kind: "minimize", target: "b", of: "space" }], mk(), { flat: true });
    expect(flat.pinned).toBeUndefined();
    expect(inGroup(group(flat, null))).toEqual(["c"]);
    expect(group(flat, null).children[0]).toMatchObject({ pinned: true });
    expect(group(flat, "g1").children.map((c: any) => [c.id, !!c.minimized])).toEqual([["a", false], ["b", true]]);
    expect(group(flat, "g2")).toMatchObject({ minimized: true });
  });

  it("changes are per machine: another machine's scope is untouched", () => {
    const t = buildTree({ sessions: [mk(), mk({ id: "m2", name: "vps" })] }, ov({ kind: "move", space: "c", after: null }));
    expect(names(t.machines[0]!.children as any)).toEqual(names(buildTree({ sessions: [mk()] }, ov({ kind: "move", space: "c", after: null })).machines[0]!.children as any));
    expect(inGroup(t.machines[1]!.children.find((c: any) => c.id === null) as GroupNode)).toEqual(["c"]);
    expect(t.phoneChanges).toBe(1);
  });

  it("names the changes whose target is gone; prunable only while connected and documents were read", () => {
    const gone: Op[] = [{ kind: "pin", space: "x" }, { kind: "setGroup", space: "a", group: "gx" }];
    const ok = build(gone);
    expect(ok.dropped).toHaveLength(1);
    expect(ok.dropped[0]).toMatchObject({ scope: "m1", machineId: "m1", ops: gone, prunable: gone });
    expect(ok.phoneChanges).toBe(0);
    // reconnecting: nothing is pruned
    expect(build(gone, mk({ status: { kind: "reconnecting" } })).dropped[0]!.prunable).toEqual([]);
    // layout never read (version 0): nothing is pruned
    expect(build(gone, mk({ layout: { version: 0, spaces: [] } })).dropped[0]!.prunable).toEqual([]);
    // space-meta unreadable: changes about groups stay, the others go
    expect(build(gone, mk({ meta: undefined })).dropped[0]!.prunable).toEqual([gone[0]]);
  });

  it("a remote machine's changes live in its own scope", () => {
    const rl = layoutOf(space("mb/a", "ra", [], "mb"), space("mb/b", "rb", [], "mb"));
    const s = session({ layout: rl, remotes: [{ name: "mb", state: "ready", connected: true }] });
    const t = buildTree({ sessions: [s] }, { "m1>mb": [{ kind: "move", space: "mb/b", after: null }] });
    const remote = t.machines.find((m) => m.machine === "mb")!;
    expect((remote.children as any[]).map((c) => c.id)).toEqual(["mb/b", "mb/a"]);
    expect(t.phoneChanges).toBe(1);
  });
});
