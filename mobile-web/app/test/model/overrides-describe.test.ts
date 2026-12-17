import { describe, expect, it } from "vitest";
import { describeOp, namesFrom } from "../../src/layout-overrides/describe";
import type { Op } from "../../src/layout-overrides/types";

const names = namesFrom({ s1: "dotfiles", s2: "herdr-core", s3: "notes" }, { g1: "work", g2: "later", "p:x": "Reading" });

describe("describeOp", () => {
  const table: [Op, string][] = [
    [{ kind: "setGroup", space: "s1", group: null }, "dotfiles: back to Ungrouped"],
    [{ kind: "setGroup", space: "s1", group: "g1" }, "dotfiles: in group work"],
    [{ kind: "unpin", space: "s2" }, "herdr-core: unpinned"],
    [{ kind: "pin", space: "s2" }, "herdr-core: pinned"],
    [{ kind: "deleteGroup", group: "g2" }, "group later: removed"],
    [{ kind: "newGroup", id: "p:x", name: "Reading", after: null }, "group Reading: added on this phone"],
    [{ kind: "renameGroup", group: "g1", name: "office" }, "group work: renamed to office"],
    [{ kind: "move", space: "s3", after: null }, "notes: moved to the top"],
    [{ kind: "move", space: "s3", after: "s1" }, "notes: moved after dotfiles"],
    [{ kind: "moveGroup", group: "g2", after: "g1" }, "group later: moved after group work"],
    [{ kind: "moveGroup", group: "g2", after: null }, "group later: moved to the top"],
    [{ kind: "minimize", target: "s1", of: "space" }, "dotfiles: minimized"],
    [{ kind: "minimize", target: "g1", of: "group" }, "group work: minimized"],
    [{ kind: "restore", target: "s3", of: "space" }, "notes: restored"],
    [{ kind: "pin", space: "gone" }, "gone: pinned"],
  ];
  it.each(table)("%j", (op, words) => expect(describeOp(op, names)).toBe(words));
});
