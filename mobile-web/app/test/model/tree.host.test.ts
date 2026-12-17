import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { SpaceNode } from "../../src/model/tree-types";
import { agent, layoutOf, meta, session, space, spacesIn } from "./tree-fixtures";

const base = () => session({ layout: layoutOf(space("s1", "alpha", [["t1"]]), space("s2", "beta", [["t2"]])), terminals: [agent("t1", "working"), agent("t2", "idle")] });
const first = (s = base(), host?: Parameters<typeof buildTree>[0]["host"]) => spacesIn(buildTree({ sessions: [s], host }).machines[0]!);

describe("host data in the tree", () => {
  it("creating rows go after the repo's children, once; failed keeps its flag", () => {
    const [alpha, beta] = first(base(), { creating: [{ id: "c1", name: "dark-mode", repo: "/work/alpha", stage: "fetching" }, { id: "c2", name: "bad", repo: "/work/alpha", failed: true }] }) as SpaceNode[];
    expect(alpha!.children.map((c) => c.kind)).toEqual(["creating", "creating"]);
    expect(alpha!.children[0]).toMatchObject({ kind: "creating", name: "dark-mode", stage: "fetching" });
    expect(alpha!.children[1]).toMatchObject({ failed: true });
    expect(beta!.children).toEqual([]);
  });

  it("a creating row sits after nested worktrees", () => {
    const s = session({ layout: layoutOf(space("s1", "alpha", [["t1"]]), space("s2", "alpha-wt", [["t2"]])), terminals: [agent("t1", "idle"), agent("t2", "idle")], meta: meta({ s2: { parent: "s1" } }) });
    const alpha = spacesIn(buildTree({ sessions: [s], host: { creating: [{ id: "c1", name: "x", repo: "/work/alpha" }] } }).machines[0]!)[0]!;
    expect(alpha.children.map((c) => c.kind)).toEqual(["space", "creating"]);
  });

  it("watched commands ring the agent, its space; the label does too", () => {
    const [alpha, beta] = first(base(), { watched: (a) => a === "t1" }) as SpaceNode[];
    expect(alpha!.rows[0]).toMatchObject({ bell: true });
    expect(alpha!.bell).toBe(true);
    expect(beta!.bell).toBeUndefined();
    const s = session({ layout: layoutOf(space("s1", "alpha", [["t1"]])), terminals: [agent("t1", "idle", { labels: { "herdr.seen": "0", "herdr.watch": "1" } })] });
    expect(spacesIn(buildTree({ sessions: [s] }).machines[0]!)[0]!.bell).toBe(true);
  });

  it("git from the source gives branch, ahead and behind; absent host: no fields, no throw", () => {
    const git = { space: (id: string) => (id === "s1" ? { repo: "r", branch: "feat", ahead: 2, behind: 1 } : null) };
    const [alpha, beta] = spacesIn(buildTree({ sessions: [base()], git }).machines[0]!) as SpaceNode[];
    expect(alpha).toMatchObject({ branch: "feat", ahead: 2, behind: 1 });
    expect(beta!.branch).toBeUndefined();
    const plain = first() as SpaceNode[];
    expect(plain[0]!.bell).toBeUndefined();
    expect(plain[0]!.children).toEqual([]);
  });
});
