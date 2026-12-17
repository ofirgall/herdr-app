import { describe, expect, it } from "vitest";
import { matches, queryWords, searchOpen, tildePath, type SearchMachine } from "../../src/model/open-search";
import type { AgentRow } from "../../src/core/labels";

const row = (address: string, program: string, group: AgentRow["group"], title = ""): AgentRow => ({
  machineId: "m1", machineName: "mbp", address, group, pinned: false, status: "working", program, title, cwd: "", folder: "", place: "", turn: 0, child: false,
} as AgentRow);

const mbp: SearchMachine = {
  id: "m1", name: "mbp",
  layout: {
    version: 1,
    spaces: [
      { id: "s1", name: "herdr-app", folder: "/Users/me/work/herdr-app", tabs: [
        { id: "t1", name: "main", terminals: ["a1", "a2"], webs: [{ id: "w1", url: "http://127.0.0.1:5174/" }] },
        { id: "t2", name: "logs", terminals: ["a3"] },
      ] },
      { id: "s2", name: "notes", folder: "/home/me/notes", tabs: [{ id: "t3", name: "shell", terminals: [] }] },
      { id: "mb-air/s9", name: "remote thing", folder: "/Users/o/x", machine: "mb-air", tabs: [] },
    ],
  },
  terminals: [
    { address: "a1", title: "fix pairing race" }, { address: "a2", title: "" }, { address: "a3", title: "tail -f" },
  ],
  rows: [row("a1", "claude", "needs-you", "fix pairing race"), row("a2", "codex", "idle")],
  branches: { s1: "mobile-tree" },
};

const find = (q: string, opts = {}) => searchOpen([mbp], q, opts);

describe("matches (ported from the old find box)", () => {
  it("needs every word, any case", () => {
    expect(matches(["foo", "bar"], "Foo and BAR")).toBe(true);
    expect(matches(["foo", "baz"], "Foo and BAR")).toBe(false);
    expect(matches([], "x")).toBe(true);
    expect(queryWords("  A  b ")).toEqual(["a", "b"]);
  });
});

describe("searchOpen", () => {
  it("finds nothing for an empty query", () => {
    expect(find("")).toEqual([]);
    expect(find("   ")).toEqual([]);
  });

  it("finds a space by name, folder, branch or machine, with the navigator's subtitle", () => {
    for (const q of ["herdr", "work/herdr", "mobile-tree", "MBP herdr"]) {
      expect(find(q).find((r) => r.kind === "space" && r.space === "s1"), q).toBeTruthy();
    }
    const r = find("herdr").find((x) => x.kind === "space")!;
    expect(r.subtitle).toBe("mobile-tree ~/work/herdr-app @mbp 2 tabs");
    expect(r.group).toBe("needs-you");
  });

  it("finds an agent by its title, with kind agent and the where-subtitle", () => {
    const r = find("pairing");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "agent", name: "claude", subtitle: "herdr-app · main · fix pairing race", address: "a1", space: "s1", tab: "t1", group: "needs-you" });
  });

  it("finds by program and by address", () => {
    expect(find("codex").map((r) => r.address)).toEqual(["a2"]);
    expect(find("a3").map((r) => [r.kind, r.name])).toEqual([["terminal", "tail -f"]]);
  });

  it("finds a tab by name", () => {
    const r = find("logs");
    expect(r.map((x) => x.kind)).toEqual(["tab"]);
    expect(r[0]).toMatchObject({ tab: "t2", subtitle: "herdr-app · 1 terminal" });
  });

  it("finds a web pane by port (the old find box case)", () => {
    const r = find("5174");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "web", name: "127.0.0.1:5174", url: "http://127.0.0.1:5174/", subtitle: "herdr-app · main", webId: "w1" });
  });

  it("every word must match, in the same entity", () => {
    expect(find("claude pairing")).toHaveLength(1);
    expect(find("claude zzz")).toEqual([]);
  });

  it("orders spaces, agents, tabs, terminals, web", () => {
    const kinds = find("a").map((r) => r.kind);
    const rank = ["space", "agent", "tab", "terminal", "web"];
    expect(kinds).toEqual([...kinds].sort((x, y) => rank.indexOf(x) - rank.indexOf(y)));
  });

  it("uses a forwarded space's own machine name", () => {
    const r = find("mb-air");
    expect(r[0]).toMatchObject({ kind: "space", machine: "mb-air", subtitle: "~/x @mb-air 0 tabs", name: "remote thing" });
  });

  it("works across machines and keeps keys unique", () => {
    const vps: SearchMachine = { id: "m2", name: "vps", layout: { version: 1, spaces: [{ id: "s1", name: "herdr-app", folder: "/root/x", tabs: [] }] }, terminals: [], rows: [] };
    const r = searchOpen([mbp, vps], "herdr");
    expect(r.map((x) => x.machine)).toEqual(["mbp", "vps"]);
    expect(new Set(r.map((x) => x.key)).size).toBe(2);
  });

  it("hide agent text blanks titles for matching and display", () => {
    expect(find("pairing", { hideText: true })).toEqual([]);
    expect(find("claude", { hideText: true })[0]!.subtitle).toBe("herdr-app · main");
  });

  it("tildePath shortens home folders", () => {
    expect(tildePath("/Users/me/a")).toBe("~/a");
    expect(tildePath("/home/me")).toBe("~");
    expect(tildePath("/root/x")).toBe("~/x");
    expect(tildePath("/srv/a")).toBe("/srv/a");
  });
});
