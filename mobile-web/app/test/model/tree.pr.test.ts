import { describe, expect, it } from "vitest";
import { buildTree, headerTokens } from "../../src/model/tree";
import type { AgentNode, SpaceNode } from "../../src/model/tree-types";
import { agent, layoutOf, session, space } from "./tree-fixtures";

const prs = (open: object[]) => ({ repos: { "o/r": { open } } });
const busy = { number: 412, branch: "mobile-tree", title: "Tree", url: "https://gh/412", ci: "fail", conflict: true, threads: { human: 2, bot: 1 }, review: "changes", draft: true };

describe("PR tokens on space headers", () => {
  const git = { space: () => ({ repo: "r", branch: "mobile-tree", ahead: 2 }) };

  it("failing CI + threads + draft: the three most urgent glyphs, in token order, then #N", () => {
    const tree = buildTree({ sessions: [session({ layout: layoutOf(space("s", "mobile-tree")), prs: prs([busy]) })], git });
    const pr = (tree.machines[0].children[0] as SpaceNode).pr!;
    expect(pr).toMatchObject({ number: 412, url: "https://gh/412" });
    expect(pr.tokens.map((t) => t.kind)).toEqual(["conflict", "ci", "review", "id"]);
    expect(pr.tokens.at(-1)!.text).toMatch(/#412$/);
  });

  it("keeps token order but drops the least urgent when there are more than three", () => {
    const tokens = [
      { kind: "conflict", color: "conflict" }, { kind: "ci", color: "ci_pass" }, { kind: "threads", color: "human_threads" },
      { kind: "bot", color: "bot_threads" }, { kind: "review", color: "approved" }, { kind: "id", color: "id" },
    ].map((t) => ({ ...t, text: t.kind, tone: "x", tip: "" }));
    expect(headerTokens(tokens).map((t) => t.kind)).toEqual(["conflict", "threads", "bot", "id"]);
  });

  it("merged and queued PRs carry only their signal and the number", () => {
    const tree = buildTree({ sessions: [session({ layout: layoutOf(space("s", "x")), prs: prs([{ ...busy, merged_at: "t" }]) })], git });
    expect((tree.machines[0].children[0] as SpaceNode).pr!.tokens.map((t) => t.kind)).toEqual(["merged", "id"]);
  });

  it("no PR doc, no branch, or a branch without a PR: no tokens, no throw", () => {
    const layout = layoutOf(space("s", "x"));
    expect((buildTree({ sessions: [session({ layout })], git }).machines[0].children[0] as SpaceNode).pr).toBeUndefined();
    expect((buildTree({ sessions: [session({ layout, prs: prs([busy]) })] }).machines[0].children[0] as SpaceNode).pr).toBeUndefined();
    expect((buildTree({ sessions: [session({ layout, prs: "garbage" })], git }).machines[0].children[0] as SpaceNode).pr).toBeUndefined();
  });
});

describe("an agent on another branch than its space", () => {
  const layout = layoutOf(space("s", "mobile-tree", [["t1", "t2"]]));
  const git = {
    space: () => ({ repo: "r", branch: "mobile-tree" }),
    agent: (a: string) => (a === "t1" ? { repo: "r", branch: "mobile-tree" } : { repo: "r", branch: "other" }),
  };
  const terminals = [agent("t1", "idle"), agent("t2", "idle")];
  const open = prs([busy, { number: 9, branch: "other", ci: "pass" }]);

  it("shows its own checkout's tokens; the agent on the space's branch shows none", () => {
    const card = buildTree({ sessions: [session({ layout, terminals, prs: open })], git }).machines[0].children[0] as SpaceNode;
    const [a, b] = card.rows as AgentNode[];
    expect(a.pr).toBeUndefined();
    expect(b.pr!.number).toBe(9);
    expect(b.pr!.tokens.map((t) => t.kind)).toEqual(["ci", "id"]);
  });
});
