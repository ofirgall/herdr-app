import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { DeeperNode, SpaceNode } from "../../src/model/tree-types";
import { agent, layoutOf, meta, session, space } from "./tree-fixtures";

// l0 → l1 → l2 → l3 → l4 (each hangs under the one before)
const chain = session({
  layout: layoutOf(space("l0", "l0"), space("l1", "l1", [["t1"]]), space("l2", "l2"), space("l3", "l3", [["t3"]]), space("l4", "l4", [["t4"]])),
  terminals: [agent("t1", "idle"), agent("t3", "working"), agent("t4", "blocked")],
  meta: meta({ l1: { parent: "l0" }, l2: { parent: "l1" }, l3: { parent: "l2" }, l4: { parent: "l3" } }),
});

describe("depth cap", () => {
  const tree = buildTree({ sessions: [chain] });
  const l0 = tree.machines[0].children[0] as SpaceNode;
  const l2 = (l0.children[0] as SpaceNode).children[0] as SpaceNode;

  it("draws three levels inline and folds everything deeper into one counted row", () => {
    expect(l2.depth).toBe(2);
    expect(l2.children).toHaveLength(1);
    const deeper = l2.children[0] as DeeperNode;
    expect(deeper).toMatchObject({ kind: "deeper", root: "l2", count: 2 });
    expect(deeper.summary.counts).toEqual([{ status: "blocked", count: 1 }, { status: "working", count: 1 }]);
  });

  it("the depth-2 card's summary and every ancestor still count the deeper agents", () => {
    expect(l2.summary.blocked).toBe(1);
    expect(l0.summary).toMatchObject({ blocked: 1, agents: 3, spaces: 5 });
  });

  it("tapping the row opens the tree rooted at the depth-2 worktree; its children start again at depth 0's children", () => {
    const rooted = buildTree({ sessions: [chain] }, {}, {}, { root: (l2.children[0] as DeeperNode).root });
    expect(rooted.rooted).toMatchObject({ id: "l2", depth: 0 });
    expect(rooted.machines).toEqual([]);
    const l3 = rooted.rooted!.children[0] as SpaceNode;
    expect(l3).toMatchObject({ id: "l3", depth: 1 });
    expect(l3.children[0]).toMatchObject({ id: "l4", depth: 2 });
  });
});

describe("rooted tree", () => {
  it("depth starts again at 0 and the cap restarts", () => {
    const t = buildTree({ sessions: [chain] }, {}, {}, { root: "l1" });
    const l1 = t.rooted!;
    const l2 = l1.children[0] as SpaceNode;
    const l3 = l2.children[0] as SpaceNode;
    expect([l1.depth, l2.depth, l3.depth]).toEqual([0, 1, 2]);
    expect(l3.children[0]).toMatchObject({ kind: "deeper", root: "l3", count: 1 });
    expect(t.summary).toEqual(l1.summary);
  });

  it("a root that is folded still shows its content; an unknown root gives an empty tree", () => {
    const t = buildTree({ sessions: [chain] }, {}, { "s:l1": true }, { root: "l1" });
    expect(t.rooted!.rows).toHaveLength(1);
    const none = buildTree({ sessions: [chain] }, {}, {}, { root: "nope" });
    expect(none.rooted).toBeUndefined();
    expect(none.machines).toEqual([]);
  });
});
