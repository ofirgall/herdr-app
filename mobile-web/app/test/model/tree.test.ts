import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { GroupNode, MoreNode, SpaceNode } from "../../src/model/tree-types";
import { agent, layoutOf, meta, names, session, shell, space, spacesIn } from "./tree-fixtures";

const own = (s = session()) => buildTree({ sessions: [s] }).machines[0];

describe("no space-meta", () => {
  it("renders the layout flat, without groups, in the computer's order", () => {
    const m = own(session({ layout: layoutOf(space("s1", "alpha", [["t1"]]), space("s2", "beta", [["t2"]])), terminals: [agent("t1", "working"), agent("t2", "idle")] }));
    expect(m.children.map((c) => c.kind)).toEqual(["space", "space"]);
    expect(names(m.children)).toEqual(["alpha", "beta"]);
    expect(m.empty).toBe(false);
    expect(m.connected).toBe(true);
  });

  it("an empty layout is an empty machine, not an error", () => {
    const m = own();
    expect(m.empty).toBe(true);
    expect(m.children).toEqual([]);
  });

  it("works with no terminals, no remotes and no status", () => {
    const tree = buildTree({ sessions: [{ id: "m", name: "x", terminals: [], layout: layoutOf(space("s", "a", [["t1"]])) }] });
    expect(tree.machines[0].connection).toBe("connecting");
    expect((tree.machines[0].children[0] as SpaceNode).rows).toEqual([]);
  });
});

describe("agent rows", () => {
  const s = session({
    layout: {
      version: 1,
      spaces: [{ id: "s1", name: "alpha", folder: "/w/alpha", tabs: [
        { id: "tb1", name: "api", terminals: ["t1", "t2"] },
        { id: "tb2", name: "", terminals: ["t3", "t4"] },
      ] }],
    },
    terminals: [
      agent("t1", "blocked", { title: "Fix the login bug" }),
      shell("t2"),
      agent("t3", "working", { title: "claude" }),
      shell("t4", { labels: { "codediff.left": "3", "codediff.total": "8" } }),
    ],
  });
  const card = () => own(s).children[0] as SpaceNode;

  it("lists agents and review rows in tab order, plain shells left out", () => {
    expect(card().rows.map((r) => `${r.kind}:${r.address}`)).toEqual(["agent:t1", "agent:t3", "review:t4"]);
  });

  it("names an agent by its named tab, else its program; line 2 is the title when it adds to the name", () => {
    const [a, b] = card().rows as any[];
    expect(a.name).toBe("api");
    expect(a.detail).toBe("Fix the login bug");
    expect(b.name).toBe("claude");
    expect(b.detail).toBe("claude");
  });

  it("review row: left/total, named by the tab or Review", () => {
    const r = card().rows[2] as any;
    expect(r).toMatchObject({ kind: "review", review: { left: 3, total: 8 }, name: "Review" });
  });

  it("an agent with a review open carries its progress", () => {
    const x = own(session({ layout: layoutOf(space("s", "a", [["t1"]])), terminals: [agent("t1", "idle", { labels: { "herdr.seen": "0", "codediff.left": "0", "codediff.total": "4" } })] }));
    expect(((x.children[0] as SpaceNode).rows[0] as any).review).toEqual({ left: 0, total: 4 });
  });

  it("agent links come from herdr.link.* and ofir.link.*", () => {
    const x = own(session({ layout: layoutOf(space("s", "a", [["t1"]])), terminals: [agent("t1", "idle", { labels: { "herdr.link.DR-12": "https://t/DR-12", "ofir.link.old": "https://t/old" } })] }));
    expect(((x.children[0] as SpaceNode).rows[0] as any).links).toEqual({ "DR-12": "https://t/DR-12", old: "https://t/old" });
  });

  it("status: needs-you reads as blocked; the card summary counts every status", () => {
    const c = card();
    expect(c.summary).toMatchObject({ agents: 2, blocked: 1, spaces: 1 });
    expect(c.summary.counts).toEqual([{ status: "blocked", count: 1 }, { status: "working", count: 1 }]);
  });
});

describe("groups", () => {
  const spaces = [space("s1", "alpha", [["t1"]]), space("s2", "beta", [["t2"]]), space("s3", "gamma", [["t3"]]), space("s4", "delta")];
  const groups = [{ id: "g1", name: "work", machine: null }, { id: "g2", name: "empty one", machine: null }];
  const base = {
    layout: layoutOf(...spaces),
    terminals: [agent("t1", "working"), agent("t2", "done", { turn: 2 }), agent("t3", "idle")],
  };

  it("groups in the doc's order with an empty group kept, Ungrouped last", () => {
    const m = own(session({ ...base, meta: meta({ s2: { group: "g1" }, s3: { group: "g1" } }, groups) }));
    expect(m.children.map((c) => (c as GroupNode).name)).toEqual(["work", "empty one", "Ungrouped"]);
    const [work, empty, ungrouped] = m.children as GroupNode[];
    expect(names(work.children)).toEqual(["beta", "gamma"]);
    expect(empty.empty).toBe(true);
    expect(names(ungrouped.children)).toEqual(["alpha", "delta"]);
    expect(ungrouped.ungrouped).toBe(true);
  });

  it("folded group: no children, summary keeps the counts, Ungrouped never folds", () => {
    const folds = { "g:m:m1:g1": true, "g:m:m1:ungrouped": true } as const;
    const m = buildTree({ sessions: [session({ ...base, meta: meta({ s2: { group: "g1" }, s3: { group: "g1" } }, groups) })] }, {}, folds).machines[0];
    const work = m.children[0] as GroupNode;
    expect(work.folded).toBe(true);
    expect(work.children).toEqual([]);
    expect(work.summary.spaces).toBe(2);
    expect(work.summary.counts).toEqual([{ status: "done", count: 1 }, { status: "idle", count: 1 }]);
    expect((m.children[2] as GroupNode).folded).toBe(false);
  });

  it("a machine without groups shows no group headers even when the doc names other machines' groups", () => {
    const m = own(session({ ...base, meta: meta({}, [{ id: "gx", name: "elsewhere", machine: "devbox" }]) }));
    expect(m.children.every((c) => c.kind === "space")).toBe(true);
  });

  it("a worktree reads its root's group", () => {
    const m = own(session({ layout: layoutOf(space("r", "repo"), space("w", "wt")), meta: meta({ r: { group: "g1" }, w: { parent: "r", group: "g2" } }, groups) }));
    const work = m.children[0] as GroupNode;
    expect(names(work.children)).toEqual(["repo"]);
    expect(names((work.children[0] as SpaceNode).children)).toEqual(["wt"]);
    expect((m.children[1] as GroupNode).empty).toBe(true);
  });
});

describe("minimized", () => {
  const sess = (extra: object = {}) => session({
    layout: layoutOf(space("s1", "alpha", [["t1"]]), space("s2", "beta", [["t2"]]), space("s3", "gamma")),
    terminals: [agent("t1", "idle"), agent("t2", "blocked")], ...extra,
  });

  it("minimized spaces leave the list and come back as one more row with their counts", () => {
    const m = own(sess({ meta: meta({ s2: { minimized: true } }) }));
    expect(m.children.map((c) => c.kind)).toEqual(["space", "space", "more"]);
    const more = m.children[2] as MoreNode;
    expect(more.what).toBe("spaces");
    expect(names(more.items)).toEqual(["beta"]);
    expect(more.summary.blocked).toBe(1);
    expect(m.summary.blocked).toBe(1);
  });

  it("minimized groups fold into a more-groups row at the end of the machine", () => {
    const groups = [{ id: "g1", name: "a", machine: null }, { id: "g2", name: "b", machine: null, minimized: true }];
    const m = own(sess({ meta: meta({ s2: { group: "g2" } }, groups) }));
    expect(m.children.map((c) => c.kind)).toEqual(["group", "group", "more"]);
    const more = m.children[2] as MoreNode;
    expect(more.what).toBe("groups");
    expect(names(more.items)).toEqual(["b"]);
    expect(more.summary.blocked).toBe(1);
    expect(m.summary.blocked).toBe(1);
  });

  it("a minimized worktree sits in its parent's more row", () => {
    const m = own(session({ layout: layoutOf(space("r", "repo"), space("w", "wt")), meta: meta({ w: { parent: "r", minimized: true } }) }));
    const repo = m.children[0] as SpaceNode;
    expect(repo.children.map((c) => c.kind)).toEqual(["more"]);
  });
});

describe("blocked is never hidden by folding", () => {
  it("a blocked agent in a folded group counts on the group, the machine and the tree", () => {
    const s = session({
      layout: layoutOf(space("s1", "alpha", [["t1"]]), space("s2", "beta")),
      terminals: [agent("t1", "blocked")],
      meta: meta({ s1: { group: "g1" } }, [{ id: "g1", name: "work", machine: null }]),
    });
    const tree = buildTree({ sessions: [s] }, {}, { "g:m:m1:g1": true });
    const m = tree.machines[0];
    expect((m.children[0] as GroupNode).summary.blocked).toBe(1);
    expect(m.summary.blocked).toBe(1);
    expect(tree.summary).toMatchObject({ agents: 1, blocked: 1 });
  });

  it("a folded space and a folded machine keep the count", () => {
    const s = session({ layout: layoutOf(space("s1", "alpha", [["t1"]])), terminals: [agent("t1", "blocked")] });
    const tree = buildTree({ sessions: [s] }, {}, { "s:s1": true });
    const card = tree.machines[0].children[0] as SpaceNode;
    expect(card.rows).toEqual([]);
    expect(card.summary.blocked).toBe(1);
    const shut = buildTree({ sessions: [s] }, {}, { "m:m1": true }).machines[0];
    expect(shut.children).toEqual([]);
    expect(shut.summary.blocked).toBe(1);
  });
});

describe("nesting", () => {
  it("worktrees nest under their parent from space-meta, depth counted", () => {
    const m = own(session({
      layout: layoutOf(space("a", "root"), space("b", "child"), space("c", "grandchild"), space("d", "other")),
      meta: meta({ b: { parent: "a" }, c: { parent: "b" } }),
    }));
    expect(names(m.children)).toEqual(["root", "other"]);
    const root = m.children[0] as SpaceNode;
    const child = root.children[0] as SpaceNode;
    expect([root.depth, child.depth, (child.children[0] as SpaceNode).depth]).toEqual([0, 1, 2]);
    expect(child.worktree).toBe(true);
    expect(root.worktree).toBe(false);
    expect(root.summary.spaces).toBe(3);
  });

  it("root:true keeps a space at the top", () => {
    const m = own(session({ layout: layoutOf(space("a", "root"), space("b", "child")), meta: meta({ b: { root: true, parent: "a" } }) }));
    expect(names(m.children)).toEqual(["root", "child"]);
  });

  it("git info nests a linked worktree under its repo's main space", () => {
    const git = { space: (id: string) => (id === "a" ? { repo: "r" } : { repo: "r", linked: true }) };
    const tree = buildTree({ sessions: [session({ layout: layoutOf(space("a", "main"), space("b", "wt")) })], git });
    expect(names((tree.machines[0].children[0] as SpaceNode).children)).toEqual(["wt"]);
  });

  it("space-meta links and branch/ahead/behind from the host", () => {
    const git = { space: () => ({ repo: "r", branch: "feat", ahead: 2, behind: 1 }) };
    const tree = buildTree({ sessions: [session({ layout: layoutOf(space("a", "x")), meta: meta({ a: { links: { DR: "https://t/DR" } } }) })], git });
    expect(tree.machines[0].children[0]).toMatchObject({ branch: "feat", ahead: 2, behind: 1, links: { DR: "https://t/DR" } });
  });
});

describe("machines", () => {
  it("own core first, then the machines it reaches, with their reasons", () => {
    const s = session({
      layout: layoutOf(space("a", "mine", [["t1"]]), space("mb/x", "theirs", [["mb/t9"]], "mb")),
      terminals: [agent("t1", "idle"), agent("mb/t9", "blocked")],
      remotes: [{ name: "devbox", state: "needs_login", connected: false, reason: "devbox needs login" }, { name: "mb", state: "connected", connected: true }],
    });
    const tree = buildTree({ sessions: [s] });
    expect(tree.machines.map((m) => [m.name, m.machine, m.via])).toEqual([["mbp", null, undefined], ["devbox", "devbox", "mbp"], ["mb", "mb", "mbp"]]);
    expect(tree.machines[1]).toMatchObject({ connected: false, reason: "devbox needs login", empty: true });
    expect(tree.machines[2].summary.blocked).toBe(1);
    expect((tree.machines[2].children[0] as SpaceNode).machine).toBe("mb");
    expect(tree.summary).toMatchObject({ agents: 2, blocked: 1 });
  });

  it("a session that is not connected keeps its last rows", () => {
    const m = own(session({ status: { kind: "unreachable", reason: "timeout" }, layout: layoutOf(space("a", "x", [["t1"]])), terminals: [agent("t1", "idle")] }));
    expect(m).toMatchObject({ connected: false, connection: "unreachable", reason: "timeout" });
    expect(spacesIn(m)[0].rows).toHaveLength(1);
  });
});

describe("focused agent", () => {
  it("marks the agent in each tab's focused pane", () => {
    const sp = space("s1", "alpha", [["t1", "t2"]]);
    sp.tabs[0].focusedTerminal = "t2";
    const m = own(session({ layout: layoutOf(sp), terminals: [agent("t1", "working"), agent("t2", "idle")] }));
    const rows = (m.children[0] as SpaceNode).rows as any[];
    expect(rows.map((r) => [r.address, !!r.focused])).toEqual([["t1", false], ["t2", true]]);
  });
});
