import { describe, expect, test } from "bun:test";
import { nestSpaces } from "../space-tree.js";

const R = "/r/.git";
const git = (linked) => ({ repo: R, linked });
const run = (ids, gits, parents = {}) =>
  nestSpaces(ids, { idOf: (i) => i, gitOf: (i) => gits[i] ?? null, parentOf: (i) => parents[i] ?? null })
    .map((n) => [n.item, n.depth, n.last, n.parent]);

describe("nestSpaces", () => {
  test("a space with a parent hangs under it, one level below its repo's worktrees", () => {
    const gits = { main: git(false), scale: git(true), idp: git(true), other: git(true) };
    expect(run(["idp", "main", "scale", "other"], gits, { idp: "scale" })).toEqual([
      ["main", 0, true, null], ["scale", 1, false, "main"], ["idp", 2, true, "scale"], ["other", 1, true, "main"],
    ]);
  });
  test("a parent that is gone or a loop falls back to the repo", () => {
    const gits = { main: git(false), a: git(true), b: git(true) };
    expect(run(["main", "a", "b"], gits, { a: "gone" }).map((r) => r[1])).toEqual([0, 1, 1]);
    expect(run(["main", "a", "b"], gits, { a: "b", b: "a" }).map((r) => r[0]).sort()).toEqual(["a", "b", "main"]);
  });
  test("a linked worktree dragged out of its repo's group stays at the top", () => {
    const gits = { main: git(false), a: git(true), b: git(true) };
    expect(run(["main", "a", "b"], gits, { a: false }).map((r) => [r[0], r[1]])).toEqual([["main", 0], ["b", 1], ["a", 0]]);
  });
  test("non-git spaces are roots; no spaces is empty", () => {
    expect(run(["x", "y"], {}).map((r) => r[1])).toEqual([0, 0]);
    expect(run([], {})).toEqual([]);
  });
});
