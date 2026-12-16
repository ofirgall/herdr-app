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
      { id: "c1", name: "work", terminals: ["t1", "t2", "t3", "t4"], focused: "p2" },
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
