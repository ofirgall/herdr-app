import { describe, expect, it } from "vitest";
import { activityTree, TREE_LEVELS } from "../../src/ui/sheets/AgentSheet";
import type { ActivityLine } from "../../src/ui/rows/activity";

const sub = (id: string): ActivityLine => ({ id, kind: "subagent", state: "running", description: id });
const shell = (id: string): ActivityLine => ({ id, kind: "shell", state: "running", description: id });
const shape = (rows: ReturnType<typeof activityTree>) => rows.map((r) => `${r.depth}:${r.line.id}${r.folded ? `+${r.folded}` : ""}`);

describe("activityTree", () => {
  it("nests subagents under their parent, three levels deep, and keeps shells top-level", () => {
    const lines = [sub("a3"), sub("a1"), shell("b1"), sub("a2"), sub("a4")];
    const parentOf = new Map([["a2", "a1"], ["a3", "a2"]]);
    expect(shape(activityTree(lines, parentOf))).toEqual(["0:a1", "1:a2", "2:a3", "0:b1", "0:a4"]);
  });

  it("draws an orphan whose parent is gone at the top", () => {
    expect(shape(activityTree([sub("x"), sub("y")], new Map([["y", "gone"]])))).toEqual(["0:x", "0:y"]);
  });

  it("folds levels past the sixth into a count", () => {
    const ids = Array.from({ length: 9 }, (_, i) => `n${i}`);
    const parentOf = new Map(ids.slice(1).map((id, i) => [id, ids[i]!] as [string, string]));
    const rows = activityTree(ids.map(sub), parentOf);
    expect(rows).toHaveLength(TREE_LEVELS);
    expect(shape(rows).at(-1)).toBe("5:n5+3");
  });

  it("survives a parent cycle", () => {
    const rows = activityTree([sub("p"), sub("q")], new Map([["p", "q"], ["q", "p"]]));
    expect(shape(rows)).toEqual(["0:p", "1:q"]);
  });
});
