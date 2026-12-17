import { expect, it } from "vitest";
import { buildTree } from "../../src/model/tree";
import { agent, layoutOf, meta, session, space } from "./tree-fixtures";

it("200 terminals in 40 spaces build in under 8 ms (median of 20)", () => {
  const spaces = Array.from({ length: 40 }, (_, i) => space(`s${i}`, `space-${i}`, [[`t${i * 5}`, `t${i * 5 + 1}`], [`t${i * 5 + 2}`, `t${i * 5 + 3}`, `t${i * 5 + 4}`]]));
  const states = ["working", "blocked", "idle", "done"];
  const terminals = Array.from({ length: 200 }, (_, i) =>
    agent(`t${i}`, states[i % 4], { turn: i % 3, title: `task ${i}`, labels: { "herdr.seen": "1", ...(i % 25 === 0 ? { "herdr.link.X": "https://x/y" } : {}) } }));
  const nesting = Object.fromEntries(spaces.slice(1, 20).map((s, i) => [s.id, { parent: `s${Math.max(0, i - 1) >> 1}` }]));
  const prs = { repos: { "o/r": { open: Array.from({ length: 30 }, (_, i) => ({ number: i + 1, branch: `b${i}`, ci: "fail", threads: { human: 1 } })) } } };
  const git = { space: (id: string) => ({ repo: "r", branch: `b${Number(id.slice(1)) % 30}`, ahead: 1 }), agent: (a: string) => ({ repo: "r", branch: `b${Number(a.slice(1)) % 30}` }) };
  const s = session({
    layout: layoutOf(...spaces), terminals, prs,
    meta: meta(nesting, [{ id: "g1", name: "work", machine: null }, { id: "g2", name: "play", machine: null }]),
  });
  const times: number[] = [];
  buildTree({ sessions: [s], git }); // warm up
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    const tree = buildTree({ sessions: [s], git });
    times.push(performance.now() - t0);
    expect(tree.summary.agents).toBe(200);
  }
  times.sort((a, b) => a - b);
  expect(times[10]).toBeLessThan(8);
});
