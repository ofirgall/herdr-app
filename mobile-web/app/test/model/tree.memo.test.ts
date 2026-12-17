import { describe, expect, it } from "vitest";
import { createTreeMemo, type SessionSource } from "../../src/ui/use-tree";
import { agent, layoutOf, space } from "./tree-fixtures";

const src = (id: string, terminals = [agent("t1", "idle")]): SessionSource => ({
  config: { id, name: id },
  state: { terminals, layout: layoutOf(space("s", "x", [["t1"]])), status: { kind: "connected" } },
});

describe("createTreeMemo", () => {
  it("returns the same tree while no input changes identity", () => {
    const memo = createTreeMemo();
    const a = src("a");
    const t1 = memo([a]);
    expect(memo([a])).toBe(t1);
    expect(t1.machines[0].machineId).toBe("a");
  });

  it("rebuilds when a session's state object is replaced", () => {
    const memo = createTreeMemo();
    const a = src("a");
    const t1 = memo([a]);
    const t2 = memo([{ ...a, state: { ...a.state } }]);
    expect(t2).not.toBe(t1);
  });

  it("rebuilds for folds, root and the opened set", () => {
    const memo = createTreeMemo();
    const a = src("a");
    const t1 = memo([a]);
    expect(memo([a], { folds: { "s:s": true } })).not.toBe(t1);
    const opened = new Map([["a", new Set(["s"])]]);
    const t3 = memo([a], { openedOnPhone: opened });
    expect(memo([a], { openedOnPhone: opened })).toBe(t3);
    expect(memo([a], { root: "s" }).rooted?.id).toBe("s");
  });
});
