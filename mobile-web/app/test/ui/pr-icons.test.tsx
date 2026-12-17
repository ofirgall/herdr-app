// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "preact";
import { prTokens } from "@herdr/agent-model/pull-requests.js";
import { buildTree } from "../../src/model/tree";
import type { PrInfo, SpaceNode } from "../../src/model/tree-types";
import { prChecks, rowGlyphs } from "../../src/model/prs";
import { PrIcon, PR_ICON_KEYS } from "../../src/ui/pr-icons";
import { PrTokens as RowTokens } from "../../src/ui/rows/Tokens";
import { PrTokens as PartTokens } from "../../src/ui/sheets/parts";
import { Glyph } from "../../src/ui/sheets/PrSheet";
import { layoutOf, session, space } from "../model/tree-fixtures";

const PUA = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/u;

const prs = [
  { number: 1, branch: "a", title: "t", url: "https://github.com/o/r/pull/1", ci: "fail", conflict: true, threads: { human: 2, bot: 1 }, review: "changes", draft: true },
  { number: 2, branch: "b", title: "t", url: "https://github.com/o/r/pull/2", ci: "pass", review: "approved" },
  { number: 3, branch: "c", title: "t", url: "https://github.com/o/r/pull/3", ci: "pending", review: "required" },
  { number: 4, branch: "d", title: "t", url: "https://github.com/o/r/pull/4", merged_at: "t" },
  { number: 5, branch: "e", title: "t", url: "https://github.com/o/r/pull/5", queued: true },
];

const prInfo = (pr: any): PrInfo => {
  const tree = buildTree({ sessions: [session({ layout: layoutOf(space("s", pr.branch)), prs: { repos: { "o/r": { open: [pr] } } } })], git: { space: () => ({ repo: "r", branch: pr.branch }) } });
  return (tree.machines[0].children[0] as SpaceNode).pr!;
};

describe("PR glyphs without a Nerd Font", () => {
  it("the model's tokens carry no private-use code points", () => {
    for (const pr of prs) {
      expect(prInfo(pr).tokens.map((t) => t.text).join("")).not.toMatch(PUA);
      expect(rowGlyphs(pr).map((t) => t.text).join("")).not.toMatch(PUA);
    }
    expect(prChecks({ ...prs[0], checks: [{ name: "x", state: "failure" }, { name: "y", state: "pending" }] })!.items.map((c) => c.glyph).join("")).not.toMatch(PUA);
  });

  it("every renderer draws an svg per glyph token and no private-use text", () => {
    const host = document.createElement("div");
    for (const pr of prs) {
      const info = prInfo(pr);
      render(<><RowTokens pr={info} machineId="m" /><PartTokens pr={info} />{rowGlyphs(pr).map((t, i) => <Glyph key={i} t={t} />)}</>, host);
      expect(host.textContent).not.toMatch(PUA);
      const glyphs = info.tokens.filter((t) => t.kind !== "id").length;
      expect(host.querySelectorAll(".tok svg.pri").length).toBe(glyphs);
      expect(host.querySelectorAll(".ptok svg.pri").length).toBe(glyphs);
    }
  });

  it("every token color the model emits has an icon", () => {
    const colors = new Set(prs.flatMap((pr) => (prTokens(pr) as any[]).map((t) => t.color)).filter((c) => c !== "id"));
    for (const c of colors) expect(PR_ICON_KEYS, c).toContain(c === "ci_run" ? "ci_run" : c);
    const host = document.createElement("div");
    render(<PrIcon color="ci_pending" />, host);
    expect(host.querySelector("svg")).not.toBeNull();
  });
});
