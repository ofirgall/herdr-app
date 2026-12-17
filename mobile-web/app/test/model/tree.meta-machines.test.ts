import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { GroupNode } from "../../src/model/tree-types";
import { layoutOf, meta, session, space, spacesIn } from "./tree-fixtures";

const layout = layoutOf(space("a", "alpha"), space("mb/x", "rx", [], "mb"), space("mb/y", "ry", [], "mb"), space("mb/x-wt", "rx-wt", [], "mb"));
const own = meta({}, [{ id: "g-own", name: "own group", machine: null }]);
const remote = meta({ x: { group: "g-r" }, "x-wt": { parent: "x" } }, [{ id: "g-r", name: "remote group", machine: null }]);
const remotes = [{ name: "mb", state: "ready", connected: true }];

describe("space-meta by machine", () => {
  it("each machine's spaces and groups come from its own document", () => {
    const s = session({ layout, remotes, meta: { "": own, mb: remote } });
    const [mine, mb] = buildTree({ sessions: [s] }).machines;
    expect(mine!.children.filter((c) => c.kind === "group").map((g) => (g as GroupNode).name)).toEqual(["own group", "Ungrouped"]);
    const groups = mb!.children as GroupNode[];
    expect(groups.map((g) => g.name)).toEqual(["remote group", "Ungrouped"]);
    expect(spacesIn(groups[0]!).map((x) => [x.id, x.depth])).toEqual([["mb/x", 0], ["mb/x-wt", 1]]);
    expect(groups[1]!.children.map((c: any) => c.id)).toEqual(["mb/y"]);
  });

  it("a reached machine without its own document keeps the groups this core holds for it", () => {
    const held = meta({ "mb/x": { group: "g-h" } }, [{ id: "g-h", name: "held", machine: "mb" }]);
    const mb = buildTree({ sessions: [session({ layout, remotes, meta: { "": held } })] }).machines[1]!;
    expect((mb.children as GroupNode[]).map((g) => g.name)).toEqual(["held", "Ungrouped"]);
  });
});
