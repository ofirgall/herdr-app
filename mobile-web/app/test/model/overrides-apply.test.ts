import { describe, expect, it } from "vitest";
import { applyOverrides, type LayoutBase } from "../../src/layout-overrides/apply";
import type { Op } from "../../src/layout-overrides/types";

const sp = (id: string, group: string | null = null, extra: object = {}) => ({ id, root: true, group, minimized: false, ...extra });
const base: LayoutBase = {
  groups: [{ id: "g1", name: "work", minimized: false }, { id: "g2", name: "later", minimized: true }],
  spaces: [sp("a", "g1"), sp("b", "g1"), sp("c"), sp("d", "g2"), { ...sp("a-wt"), root: false }],
};
const ids = (r: ReturnType<typeof applyOverrides>) => r.tree.spaces.filter((s) => s.root).map((s) => s.id);
const run = (...ops: Op[]) => applyOverrides(base, ops);

describe("applyOverrides", () => {
  it("no ops: the computer's layout", () => {
    const r = run();
    expect(ids(r)).toEqual(["a", "b", "c", "d"]);
    expect(r.tree.groups.map((g) => [g.id, g.minimized, g.phone])).toEqual([["g1", false, false], ["g2", true, false]]);
    expect(r.live).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it("move: after a space, or first", () => {
    expect(ids(run({ kind: "move", space: "c", after: "a" }))).toEqual(["a", "c", "b", "d"]);
    expect(ids(run({ kind: "move", space: "d", after: null }))).toEqual(["d", "a", "b", "c"]);
  });

  it("setGroup: into a group or Ungrouped; a worktree stays with its root", () => {
    const r = run({ kind: "setGroup", space: "c", group: "g1" }, { kind: "setGroup", space: "a", group: null });
    expect(r.tree.spaces.map((s) => [s.id, s.group])).toEqual([["a", null], ["b", "g1"], ["c", "g1"], ["d", "g2"], ["a-wt", null]]);
    // a worktree itself cannot be moved: nothing to apply
    expect(run({ kind: "move", space: "a-wt", after: null }).dropped).toHaveLength(1);
    expect(run({ kind: "setGroup", space: "a-wt", group: "g1" }).dropped).toHaveLength(1);
  });

  it("moveGroup, newGroup (phone), renameGroup, deleteGroup", () => {
    const r = run(
      { kind: "newGroup", id: "p:1", name: "mine", after: "g1" },
      { kind: "moveGroup", group: "g2", after: null },
      { kind: "renameGroup", group: "g1", name: "job" },
    );
    expect(r.tree.groups.map((g) => [g.id, g.name, g.phone])).toEqual([["g2", "later", false], ["g1", "job", false], ["p:1", "mine", true]]);
    const d = run({ kind: "deleteGroup", group: "g1" });
    expect(d.tree.groups.map((g) => g.id)).toEqual(["g2"]);
    expect(d.tree.spaces.find((s) => s.id === "a")!.group).toBeNull();
  });

  it("a phone group works wherever its op is stored", () => {
    const r = run({ kind: "setGroup", space: "c", group: "p:1" }, { kind: "newGroup", id: "p:1", name: "mine", after: null });
    expect(r.dropped).toEqual([]);
    expect(r.tree.spaces.find((s) => s.id === "c")!.group).toBe("p:1");
    expect(r.tree.groups[0]!.id).toBe("p:1");
  });

  it("minimize and restore, for spaces (nested too) and groups; phone-only hiding is tracked", () => {
    const r = run(
      { kind: "minimize", target: "b", of: "space" }, { kind: "minimize", target: "a-wt", of: "space" },
      { kind: "restore", target: "d", of: "space" }, { kind: "restore", target: "g2", of: "group" }, { kind: "minimize", target: "g1", of: "group" },
    );
    expect([...r.tree.minimized].sort()).toEqual(["a-wt", "b"]);
    expect(r.tree.groups.map((g) => [g.id, g.minimized])).toEqual([["g1", true], ["g2", false]]);
    expect([...r.tree.phoneMinimized].sort()).toEqual(["a-wt", "b", "g1"]);
  });

  it("minimizing what the computer minimized is not a phone-only hide", () => {
    const r = applyOverrides({ ...base, spaces: [sp("a", null, { minimized: true })] }, [{ kind: "minimize", target: "a", of: "space" }]);
    expect(r.tree.minimized.has("a")).toBe(true);
    expect(r.tree.phoneMinimized.size).toBe(0);
  });

  it("pin and unpin, in pin order", () => {
    expect(run({ kind: "pin", space: "c" }, { kind: "pin", space: "a" }).tree.pinned).toEqual(["c", "a"]);
    expect(run({ kind: "pin", space: "c" }, { kind: "unpin", space: "c" }).tree.pinned).toEqual([]);
  });

  it("a computer-added space keeps its place relative to its neighbours", () => {
    const moved: Op[] = [{ kind: "move", space: "c", after: null }];
    const grown: LayoutBase = { ...base, spaces: [sp("a", "g1"), sp("notes", "g1"), sp("b", "g1"), sp("c"), sp("d", "g2")] };
    expect(applyOverrides(grown, moved).tree.spaces.map((s) => s.id)).toEqual(["c", "a", "notes", "b", "d"]);
  });

  it("targets the computer no longer has are dropped, the rest stay live", () => {
    const gone: Op[] = [
      { kind: "move", space: "x", after: null }, { kind: "move", space: "a", after: "x" }, { kind: "setGroup", space: "a", group: "gx" },
      { kind: "moveGroup", group: "gx", after: null }, { kind: "renameGroup", group: "gx", name: "n" }, { kind: "deleteGroup", group: "gx" },
      { kind: "minimize", target: "x", of: "space" }, { kind: "minimize", target: "gx", of: "group" }, { kind: "pin", space: "x" },
    ];
    const keep: Op = { kind: "pin", space: "a" };
    const r = run(...gone, keep);
    expect(r.dropped).toEqual(gone);
    expect(r.live).toEqual([keep]);
    expect(r.tree.pinned).toEqual(["a"]);
  });

  it("a phone group whose neighbour is gone goes last instead of being dropped", () => {
    const r = run({ kind: "newGroup", id: "p:1", name: "mine", after: "gone" });
    expect(r.dropped).toEqual([]);
    expect(r.tree.groups.map((g) => g.id)).toEqual(["g1", "g2", "p:1"]);
  });

  it("does not change its input", () => {
    const copy = JSON.stringify(base);
    run({ kind: "move", space: "c", after: null }, { kind: "deleteGroup", group: "g1" });
    expect(JSON.stringify(base)).toBe(copy);
  });
});
