import { describe, expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import { spaceTitle } from "../../src/model/space-title";
import type { SpaceNode } from "../../src/model/tree-types";
import { layoutOf, session, shell, space } from "./tree-fixtures";

const unnamed = (folder: string, tabs: string[][] = [["t1"]]) => ({ ...space("s1", "", tabs), folder });

describe("spaceTitle: an unnamed space is called as the desktop calls it", () => {
  it("a named space keeps its name", () => {
    expect(spaceTitle(space("s1", "api", [["t1"]]))).toBe("api");
  });

  it("without terminals it is its folder's last part", () => {
    expect(spaceTitle(unnamed("/Users/me/work/drift/"))).toBe("drift");
  });

  it("the first terminal's checkout wins over the space folder", () => {
    const recs = new Map([["t1", shell("t1", { cwd: "/Users/me/work/drift/web/src" })]]);
    const top = (_id: string, folder: string) => (folder.startsWith("/Users/me/work/drift") ? "/Users/me/work/drift" : undefined);
    expect(spaceTitle(unnamed("/Users/me/other"), recs, { top })).toBe("drift");
    // no git facts: the terminal's own folder
    expect(spaceTitle(unnamed("/Users/me/other"), recs)).toBe("src");
  });

  it("the home folder is ~", () => {
    expect(spaceTitle(unnamed("/Users/me"))).toBe("~");
    expect(spaceTitle(unnamed("/home/me/"))).toBe("~");
    expect(spaceTitle(unnamed(""))).toBe("~");
  });

  it("the tree shows the title, not an empty name", () => {
    const s = session({ layout: layoutOf(unnamed("/Users/me/work/scale-issues")), terminals: [shell("t1")] });
    const node = buildTree({ sessions: [s] }).machines[0].children[0] as SpaceNode;
    expect(node.name).toBe("scale-issues");
  });
});
