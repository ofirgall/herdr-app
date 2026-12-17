import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS, canWrite } from "../docs.js";
import { foldersOf, groupOf, groupsOf, metaSpaces, minimizedSet, parentsOf, skipSet, spaceLinks } from "../space-meta.js";
import { MAX_DOC_BYTES, fit, nextLease, prsByBranch, shouldPoll } from "../pull-requests.js";

// docs/documents.md is the contract other clients read: its JSON examples must be
// readable by the package, and it must mention every field the specs name.
const doc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../docs/documents.md"), "utf8");

/** The JSON blocks fenced as ```json <kind>. */
function examples(kind) {
  const out = [];
  for (const m of doc.matchAll(new RegExp("```json " + kind + "\\n([\\s\\S]*?)```", "g"))) out.push(JSON.parse(m[1]));
  return out;
}

describe("space-meta example", () => {
  const [meta] = examples("space-meta");
  test("is there and valid for v1", () => {
    expect(meta.v).toBe(1);
    expect(canWrite(meta, 1)).toBe(true);
  });
  test("space-meta.js reads nesting, folders, flags and links", () => {
    expect(Object.keys(metaSpaces(meta))).toEqual(["s2", "s7", "s9", "s11"]);
    expect(parentsOf(meta)).toEqual({ s7: "s2", s9: false });
    expect(foldersOf(meta)).toEqual({ s7: "/repo/.worktrees/fix-login" });
    expect([...skipSet(meta)]).toEqual(["s9"]);
    expect([...minimizedSet(meta)]).toEqual(["s11"]);
    expect(spaceLinks(meta, "s2")).toEqual({ pr: "https://github.com/acme/app/pull/41" });
  });
  test("groups: order, machine, minimized; a nested space reads its root's group", () => {
    expect(groupsOf(meta).map((g) => [g.id, g.name, g.machine, g.minimized])).toEqual([
      ["g-a1b2c3", "Work", null, false],
      ["g-9z8y7x", "On vps", "vps", true],
    ]);
    const tree = [{ id: "s2", parent: null }, { id: "s7", parent: "s2" }, { id: "s11", parent: null }];
    expect(groupOf(meta, tree, "s7")).toBe("g-a1b2c3"); // s7 names g-d4e5f6, which is not in groups
    expect(groupOf(meta, tree, "s2")).toBe("g-a1b2c3");
    expect(groupOf(meta, tree, "s11")).toBeNull();
  });
  test("a group with no name is skipped", () => {
    expect(groupsOf({ v: 1, groups: [{ id: "g1" }, { id: "g2", name: "B" }] }).map((g) => g.id)).toEqual(["g2"]);
  });
});

describe("pull-requests example", () => {
  const [prs] = examples("pull-requests");
  test("is there, v1, under the size limit", () => {
    expect(prs.v).toBe(1);
    expect(JSON.stringify(prs).length).toBeLessThan(MAX_DOC_BYTES);
    expect(fit(JSON.parse(JSON.stringify(prs)))).toEqual(prs);
  });
  test("a branch maps to its PR; merged-only branches to the merged one", () => {
    const byBranch = prsByBranch(prs);
    expect(byBranch.get("fix-login").number).toBe(41);
    expect(byBranch.get("retry").number).toBe(38);
  });
  test("the lease is read as documented", () => {
    const now = prs.lease.expires - 1000;
    expect(shouldPoll(prs, "someone-else", now)).toBe(false);
    expect(shouldPoll(prs, prs.lease.owner, now)).toBe(true);
    expect(shouldPoll(prs, "someone-else", prs.lease.expires + 1)).toBe(true);
    expect(nextLease("me", 10, 5)).toEqual({ owner: "me", expires: 15 });
  });
});

describe("the page names what the specs name", () => {
  test("document names and legacy names", () => {
    for (const d of Object.values(DOCS)) {
      expect(doc).toContain("`" + d.name + "`");
      expect(doc).toContain("`" + d.legacy + "`");
    }
  });
  test("space-meta fields", () => {
    for (const f of ["parent", "root", "folder", "skip", "minimized", "group", "links", "groups", "machine", "name", "id"]) expect(doc).toContain("`" + f + "`");
  });
  test("pull-requests fields", () => {
    for (const f of ["lease", "polled_at", "rate", "error", "repos",
      "created_at", "body", "additions", "deletions", "files", "reviewers", "requested", "unresolved", "branch", "number"]) {
      expect(doc).toContain("`" + f);
    }
    for (const f of ["owner", "expires", "open", "merged"]) expect(doc).toContain(f);
  });
  test("shared rules and state files", () => {
    for (const w of ["`v`", "compare-and-set", "900000", "Keep what you don't know", "claude-forks.tsv", "claude-sessions.tsv", "fork-requests/", "first row"]) expect(doc).toContain(w);
  });
});
