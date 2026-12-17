import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import type { PendingNode, SpaceNode } from "../../src/model/tree-types";
import { agent, layoutOf, meta, session, space } from "./tree-fixtures";

const lab = (o: Record<string, string>) => ({ "herdr.seen": "0", ...o });

describe("pending spaces", () => {
  it("a live terminal labeled with an unknown space is a pending card with its agent", () => {
    const s = session({
      layout: layoutOf(space("s1", "alpha")),
      terminals: [agent("t5", "working", { cwd: "/work/inbox-swipe", labels: lab({ "herdr.space": "mnew1", "herdr.tab": "mtab1", "herdr.space.name": "Inbox swipe" }) })],
    });
    const m = buildTree({ sessions: [s] }).machines[0];
    expect(m.children.map((c) => c.kind)).toEqual(["space", "pending"]);
    const p = m.children[1] as PendingNode;
    expect(p).toMatchObject({ id: "mnew1", name: "Inbox swipe", folder: "/work/inbox-swipe" });
    expect(p.rows.map((r) => r.address)).toEqual(["t5"]);
    expect(p.pendingTabs).toEqual([{ id: "mtab1", name: "", terminals: ["t5"] }]);
    expect(m.summary).toMatchObject({ agents: 1, spaces: 2 });
  });

  it("the name falls back to the folder's last part", () => {
    const s = session({ terminals: [agent("t5", "idle", { cwd: "/work/inbox-swipe", labels: lab({ "herdr.space": "mnew1" }) })] });
    expect((buildTree({ sessions: [s] }).machines[0].children[0] as PendingNode).name).toBe("inbox-swipe");
  });

  it("nests under herdr.space.parent when that space is shown, else stays at the top", () => {
    const labels = (parent: string) => lab({ "herdr.space": "mnew1", "herdr.space.parent": parent });
    const mk = (parent: string) => session({ layout: layoutOf(space("s1", "alpha")), terminals: [agent("t5", "idle", { labels: labels(parent) })] });
    const nested = buildTree({ sessions: [mk("s1")] }).machines[0];
    expect(nested.children).toHaveLength(1);
    expect(((nested.children[0] as SpaceNode).children[0] as PendingNode)).toMatchObject({ kind: "pending", id: "mnew1", depth: 1 });
    expect(buildTree({ sessions: [mk("gone")] }).machines[0].children.map((c) => c.kind)).toEqual(["space", "pending"]);
  });

  it("is replaced in place once the layout has the id", () => {
    const labels = lab({ "herdr.space": "s2", "herdr.tab": "tb2" });
    const terminals = [agent("t5", "idle", { labels })];
    const before = buildTree({ sessions: [session({ layout: layoutOf(space("s1", "a")), terminals })] }).machines[0];
    expect(before.children.map((c) => c.kind)).toEqual(["space", "pending"]);
    const after = buildTree({ sessions: [session({ layout: { version: 2, spaces: [space("s1", "a"), { id: "s2", name: "b", folder: "/b", tabs: [{ id: "tb2", name: "", terminals: ["t5"] }] }] }, terminals })] }).machines[0];
    expect(after.children.map((c) => c.kind)).toEqual(["space", "space"]);
    expect(((after.children[1] as SpaceNode).rows)).toHaveLength(1);
    expect((after.children[1] as SpaceNode).pendingTabs).toEqual([]);
  });

  it("an unknown tab of a known space is a pending tab there, and its agent shows", () => {
    const s = session({
      layout: layoutOf(space("s1", "alpha", [["t1"]])),
      terminals: [agent("t1", "idle"), agent("t5", "working", { labels: lab({ "herdr.space": "s1", "herdr.tab": "newtab", "herdr.tab.name": "auth ⑂" }) })],
    });
    const card = buildTree({ sessions: [s] }).machines[0].children[0] as SpaceNode;
    expect(card.kind).toBe("space");
    expect(card.pendingTabs).toEqual([{ id: "newtab", name: "auth ⑂", terminals: ["t5"] }]);
    expect(card.rows.map((r) => r.address)).toEqual(["t1", "t5"]);
  });

  it("a forwarded terminal's ids are qualified like layout ids", () => {
    const s = session({
      layout: layoutOf(space("s1", "alpha"), space("mb-air/s1", "theirs", [], "mb-air")),
      remotes: [{ name: "mb-air", state: "connected", connected: true }],
      terminals: [agent("mb-air/t9", "blocked", { labels: lab({ "herdr.space": "mnew", "herdr.tab": "tx", "herdr.space.name": "remote one", "herdr.space.parent": "s1" }) })],
    });
    const tree = buildTree({ sessions: [s] });
    const remote = tree.machines.find((m) => m.machine === "mb-air")!;
    // the id is the machine's own `s1`, qualified; the parent too
    const theirs = remote.children[0] as SpaceNode;
    const p = theirs.children[0] as PendingNode;
    expect(p).toMatchObject({ kind: "pending", id: "mb-air/mnew", name: "remote one", machine: "mb-air" });
    expect(p.rows[0]).toMatchObject({ address: "mb-air/t9", status: "blocked" });
    expect(p.pendingTabs[0].id).toBe("mb-air/tx");
    expect(tree.machines[0].children).toHaveLength(1);
    expect(remote.summary.blocked).toBe(1);
  });

  it("finished terminals and unlabeled ones make no pending space", () => {
    const s = session({ terminals: [{ ...agent("t5", "idle", { labels: lab({ "herdr.space": "x" }) }), state: "finished" }, agent("t6", "idle")] });
    expect(buildTree({ sessions: [s] }).machines[0].children).toEqual([]);
  });

  it("pending spaces are not minimized unless the meta says so, and group as Ungrouped", () => {
    const s = session({
      terminals: [agent("t5", "idle", { labels: lab({ "herdr.space": "mnew" }) })],
      meta: meta({}, [{ id: "g1", name: "work", machine: null }]),
    });
    const m = buildTree({ sessions: [s] }).machines[0];
    expect((m.children[0] as any).empty).toBe(true);
    expect((m.children[1] as any).children[0].kind).toBe("pending");
  });
});

describe("new mark", () => {
  const fresh = (extra: Record<string, string> = {}) => lab({ "herdr.space": "s1", "herdr.fresh": "phone", ...extra });
  const layout = { version: 1, spaces: [{ id: "s1", name: "alpha", folder: "/a", tabs: [{ id: "tb", name: "", terminals: ["t1"] }] }] };
  const card = (s: object) => buildTree({ sessions: [session({ layout, ...s })] }).machines[0].children[0] as SpaceNode;

  it("a fresh label marks the space", () => {
    expect(card({ terminals: [agent("t1", "idle", { labels: fresh() })] }).fresh).toBe(true);
  });

  it("an empty or missing label does not", () => {
    expect(card({ terminals: [agent("t1", "idle", { labels: fresh({ "herdr.fresh": "" }) })] }).fresh).toBeUndefined();
    expect(card({ terminals: [agent("t1", "idle")] }).fresh).toBeUndefined();
  });

  it("opened on the phone: not new; the label cleared by the desktop: not new", () => {
    expect(card({ terminals: [agent("t1", "idle", { labels: fresh() })], openedOnPhone: new Set(["s1"]) }).fresh).toBeUndefined();
    expect(card({ terminals: [agent("t1", "idle", { labels: fresh({ "herdr.fresh": "" }) })] }).fresh).toBeUndefined();
  });

  it("any one fresh terminal of the space is enough", () => {
    const twoTabs = { version: 1, spaces: [{ id: "s1", name: "alpha", folder: "/a", tabs: [{ id: "tb", name: "", terminals: ["t1", "t2"] }] }] };
    const s = session({ layout: twoTabs, terminals: [agent("t1", "idle", { labels: lab({ "herdr.space": "s1" }) }), agent("t2", "idle", { labels: fresh() })] });
    expect((buildTree({ sessions: [s] }).machines[0].children[0] as SpaceNode).fresh).toBe(true);
  });

  it("a remote machine's space is keyed by its qualified id", () => {
    const s = session({
      layout: layoutOf(space("mb/s1", "theirs", [["mb/t1"]], "mb")),
      remotes: [{ name: "mb", state: "connected", connected: true }],
      terminals: [agent("mb/t1", "idle", { labels: fresh() })],
    });
    const find = (x: object) => buildTree({ sessions: [{ ...s, ...x }] }).machines.find((m) => m.machine === "mb")!.children[0] as SpaceNode;
    expect(find({}).fresh).toBe(true);
    expect(find({ openedOnPhone: new Set(["mb/s1"]) }).fresh).toBeUndefined();
    expect(find({ openedOnPhone: new Set(["s1"]) }).fresh).toBe(true);
  });
});
