import { describe, expect, it } from "vitest";
import { EMPTY_LAYOUT, findWeb, locate, nodeTerminals, nodeWebs, parseLayout, qualifyLayout, readLayout, webPanes } from "../../src/core/layout";
import { Core } from "../../src/core/core";
import { documentFixture, pair } from "./helpers";

describe("layout", () => {
  it("walks spaces → tabs → node trees to terminal addresses, ignoring unknown fields", () => {
    const layout = parseLayout(documentFixture, 7);
    expect(layout.version).toBe(7);
    expect(layout.spaces.map((s) => [s.id, s.name, s.folder])).toEqual([["s-api", "api", "/home/me/code/api"], ["s-web", "web", "/home/me/code/web"]]);
    expect(layout.spaces[0].tabs).toEqual([
      { id: "c1", name: "work", terminals: ["t1", "t2", "t3", "t4"], focused: "p2", focusedTerminal: "t2", zoom: { id: "p2", kind: "pane" } },
      { id: "c2", name: "logs", terminals: ["t5"] }, // a nameless tab takes its root's title
    ]);
    expect(layout.spaces[1].tabs[0].terminals).toEqual([]);
  });

  it("finds where a terminal sits", () => {
    const layout = parseLayout(documentFixture);
    expect(locate(layout, "t4")!.space.name).toBe("api");
    expect(locate(layout, "t4")!.tab.id).toBe("c1");
    expect(locate(layout, "t9")).toBeUndefined();
  });

  it("tolerates a missing or odd document", () => {
    expect(parseLayout(null)).toEqual(EMPTY_LAYOUT);
    expect(parseLayout({ spaces: "no" }).spaces).toEqual([]);
    expect(parseLayout({ spaces: [null, 3, { tabs: [null, { root: null }] }] }).spaces[0].tabs[0].terminals).toEqual([]);
    expect(nodeTerminals(undefined)).toEqual([]);
  });

  it("reads through doc.get, with the machine name when asked, and never writes", async () => {
    const { transport, peer } = pair();
    peer.on("doc.get", () => ({ value: documentFixture, version: 12 }));
    peer.on("doc.set", () => { throw new Error("must not be called"); });
    const core = await Core.connect(transport);
    const layout = await readLayout(core);
    expect(layout.version).toBe(12);
    await readLayout(core, "mac");
    expect(peer.calls).toEqual([
      { method: "doc.get", params: { name: "herdr-app", on: null } },
      { method: "doc.get", params: { name: "herdr-app", on: "mac" } },
    ]);
    expect(peer.methods()).not.toContain("doc.set");
  });

  it("a machine with no document gives an empty layout", async () => {
    const { transport } = pair();
    const core = await Core.connect(transport);
    expect(await readLayout(core)).toEqual(EMPTY_LAYOUT);
  });
});

describe("web panes", () => {
  const web = (id: string, url: string, key = "url") => ({ id, type: "block", content: { mod: "@web", props: { [key]: url } } });
  const doc = {
    spaces: [
      { id: "s1", name: "site", folder: "/site", tabs: [
        { id: "c1", name: "work", root: {
          id: "r", type: "row", children: [
            { id: "p1", type: "block", content: { terminal: "t1" } },
            web("w-split", "http://127.0.0.1:5174/d/notes"),
            { id: "st", type: "stack", active: "w-stack", children: [web("w-stack", "http://localhost:3000/"), { id: "m", type: "block", content: { mod: "clock" } }] },
          ],
          // A floating block may leave out its type.
          floating: [{ id: "w-float", content: { mod: "@web", props: { url: "https://docs.example.com/guide" } }, edge: "right" }],
        } },
        { id: "c2", name: "files", root: web("w-path", "/Users/me/report.html", "path") },
        { id: "c3", name: "plain", root: { id: "p2", type: "block", content: { terminal: "t2" } } },
        { id: "c4", name: "odd", root: { id: "r4", type: "row", children: [
          { id: "x1", type: "block", content: { mod: "@web", props: {} } },
          { id: "x2", type: "block", content: { mod: "@web", props: { url: 5 } } },
          { id: "x3", type: "block", content: { mod: "web", props: { url: "http://localhost:1/" } } },
        ] } },
      ] },
    ],
  };

  it("collects @web blocks from splits, stacks and floating blocks, in tree order, with props.path read as the url", () => {
    const l = parseLayout(doc);
    expect(l.spaces[0]!.tabs[0]!.webs).toEqual([
      { id: "w-split", url: "http://127.0.0.1:5174/d/notes" },
      { id: "w-stack", url: "http://localhost:3000/" },
      { id: "w-float", url: "https://docs.example.com/guide" },
    ]);
    expect(l.spaces[0]!.tabs[0]!.terminals).toEqual(["t1"]);
    expect(l.spaces[0]!.tabs[1]!.webs).toEqual([{ id: "w-path", url: "/Users/me/report.html" }]);
    // A tab without web panes has no `webs` (and blocks without a url, or other mods, are not web panes).
    expect("webs" in l.spaces[0]!.tabs[2]!).toBe(false);
    expect("webs" in l.spaces[0]!.tabs[3]!).toBe(false);
    expect(nodeWebs(null)).toEqual([]);
  });

  it("lists every web pane with its tab, space and machine; another machine's ids are qualified like terminals", () => {
    const own = parseLayout(doc);
    const remote = qualifyLayout(parseLayout({ spaces: [{ id: "s-ios", name: "ios", folder: "", tabs: [{ id: "c1", name: "", root: web("w1", "http://localhost:5174/") }] }] }), "mb-air");
    const layout = { version: 1, spaces: [...own.spaces, ...remote.spaces] };
    const all = webPanes(layout);
    expect(all.map((w) => [w.id, w.tab, w.space, w.machine ?? ""])).toEqual([
      ["w-split", "c1", "s1", ""], ["w-stack", "c1", "s1", ""], ["w-float", "c1", "s1", ""], ["w-path", "c2", "s1", ""],
      ["mb-air/w1", "mb-air/c1", "mb-air/s-ios", "mb-air"],
    ]);
    expect(findWeb(layout, "mb-air/w1")).toMatchObject({ url: "http://localhost:5174/", machine: "mb-air" });
    expect(findWeb(layout, "w1")).toBeUndefined();
  });
});

describe("layout: focus, zoom and hidden panes", () => {
  const tab = (t: object) => parseLayout({ spaces: [{ id: "s", tabs: [{ id: "c", name: "w", ...t }] }] }).spaces[0].tabs[0];
  const blk = (id: string, terminal: string, extra: object = {}) => ({ id, type: "block", content: { terminal }, ...extra });

  it("resolves the focused block to its terminal; the document has no active space, so only focus is read", () => {
    const t = tab({ focused: "p2", root: { id: "r", type: "row", children: [blk("p1", "t1"), blk("p2", "t2")] } });
    expect(t).toMatchObject({ focused: "p2", focusedTerminal: "t2" });
    expect(tab({ root: blk("p1", "t1") }).focusedTerminal).toBeUndefined();
    expect(tab({ focused: "gone", root: blk("p1", "t1") }).focusedTerminal).toBeUndefined();
    expect("active" in parseLayout({ active: "s", spaces: [{ id: "s", active: "c", tabs: [] }] })).toBe(false);
  });

  it("reads a zoomed pane, a zoomed group, and the group a pane was zoomed inside", () => {
    const root = { id: "r", type: "row", children: [blk("p1", "t1"), { id: "g", type: "column", children: [blk("p2", "t2"), blk("p3", "t3")] }] };
    expect(tab({ zoomed: "p1", root }).zoom).toEqual({ id: "p1", kind: "pane" });
    expect(tab({ zoomed: "g", root }).zoom).toEqual({ id: "g", kind: "group" });
    expect(tab({ zoomed: "p2", outer: "g", root }).zoom).toEqual({ id: "p2", kind: "pane", outer: "g" });
    expect(tab({ root }).zoom).toBeUndefined();
  });

  it("lists hidden and minimized terminals (and those under a hidden group), and the ones behind a stack's shown child", () => {
    const t = tab({
      root: {
        id: "r", type: "row",
        children: [
          blk("p1", "t1"),
          blk("p2", "t2", { hidden: true }),
          blk("p3", "t3", { minimized: true }),
          blk("p4", "t4", { minimized: false }),
          { id: "g", type: "column", hidden: true, children: [blk("p5", "t5")] },
          { id: "st", type: "stack", active: "p7", children: [blk("p6", "t6"), blk("p7", "t7"), blk("p8", "t8", { hidden: true })] },
        ],
        floating: [blk("f1", "t9", { hidden: true })],
      },
    });
    expect(t.hidden).toEqual(["t2", "t3", "t5", "t8", "t9"]);
    expect(t.behind).toEqual(["t6"]);
    expect(t.terminals).toHaveLength(9);
    expect(tab({ root: blk("p1", "t1") }).hidden).toBeUndefined();
  });

  it("a stack shows its first open child when `active` is missing or hidden", () => {
    const st = (active?: string) => tab({ root: { id: "st", type: "stack", ...(active ? { active } : {}), children: [blk("a", "ta", { hidden: true }), blk("b", "tb"), blk("c", "tc")] } });
    expect(st().behind).toEqual(["tc"]);
    expect(st("a").behind).toEqual(["tc"]);
    expect(st("c").behind).toEqual(["tb"]);
  });

  it("marks hidden web panes, and qualifies the new fields for another machine's document", () => {
    const web = { id: "w1", type: "block", hidden: true, content: { mod: "@web", props: { url: "http://x" } } };
    const t = tab({ focused: "p1", zoomed: "p1", outer: "g", root: { id: "r", type: "row", children: [blk("p1", "t1", { hidden: true }), web] } });
    expect(t.webs).toEqual([{ id: "w1", url: "http://x", hidden: true }]);
    const q = qualifyLayout({ version: 1, spaces: [{ id: "s", name: "", folder: "", tabs: [{ ...t, behind: ["t6"] }] }] }, "mb-air").spaces[0].tabs[0];
    expect(q).toMatchObject({ focusedTerminal: "mb-air/t1", zoom: { id: "mb-air/p1", kind: "pane", outer: "mb-air/g" }, hidden: ["mb-air/t1"], behind: ["mb-air/t6"] });
  });
});
