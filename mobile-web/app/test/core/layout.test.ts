import { describe, expect, it } from "vitest";
import { EMPTY_LAYOUT, locate, nodeTerminals, parseLayout, readLayout } from "../../src/core/layout";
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
