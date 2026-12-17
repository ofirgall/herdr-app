import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { agent } from "../../../app/src/demo/fake-core";
import { makeLineage } from "../../src/data/lineage.ts";
import { tmpDir } from "../helpers.ts";
import { dataHost } from "./helpers.ts";

const row = (child: string, parent: string, at: number, cp = "", pp = "") => [child, parent, at, cp, pp].join("\t");
const term = (address: string, id: string) => ({ address, labels: { "claude.transcript": `/h/.claude/projects/-a/${id}.jsonl` } }) as any;

function setup(rows: string[], terminals: any[] = [], titles: Record<string, string> = {}) {
  const dir = tmpDir("ln-");
  const file = join(dir, "herdr-app", "claude-forks.tsv");
  mkdirSync(dirname(file), { recursive: true });
  const write = (r: string[], mtime?: number) => { writeFileSync(file, r.join("\n") + "\n"); if (mtime) utimesSync(file, mtime, mtime); };
  write(rows, 1000);
  const lineage = makeLineage({
    file: () => file,
    terminals: () => terminals,
    peek: async (t) => { const id = t.slice(t.lastIndexOf("/") + 1, -6); return titles[id] ? { title: titles[id] } : null; },
  });
  return { lineage, write };
}

describe("lineage", () => {
  it("links a parent with its running terminal and lists the child in the parent", async () => {
    const { lineage } = setup([row("B", "A", 5, "/h/.claude/projects/-a/B.jsonl", "/h/.claude/projects/-a/A.jsonl")], [term("t2", "A")], { A: "The parent chat" });
    expect((await lineage.of("B")).forkedFrom).toEqual({ id: "A", label: "The parent chat", terminal: "t2" });
    const a = await lineage.of("A");
    expect(a.forkedFrom).toBeNull();
    expect(a.forks).toEqual([{ id: "B", label: "B", terminal: null }]);
  });

  it("gives terminal null when the parent runs nowhere, labeled by its title, else the start of its prompt, else a short id", async () => {
    const dir = tmpDir("ln-");
    const file = join(dir, "forks.tsv");
    const p = (id: string) => `/h/.claude/projects/-a/${id}.jsonl`;
    writeFileSync(file, [row("B1", "titled", 1, "", p("titled")), row("B2", "prompted", 2, "", p("prompted")), row("B3", "0123456789abcdef", 3, "", p("0123456789abcdef"))].join("\n") + "\n");
    const peeks: Record<string, { title?: string; prompt?: string }> = { titled: { title: "A title" }, prompted: { prompt: "  fix   the\nbug " } };
    const lineage = makeLineage({ file: () => file, terminals: () => [], peek: async (t) => peeks[t.slice(t.lastIndexOf("/") + 1, -6)] ?? null });
    expect((await lineage.of("B1")).forkedFrom).toEqual({ id: "titled", label: "A title", terminal: null });
    expect((await lineage.of("B2")).forkedFrom).toEqual({ id: "prompted", label: "fix the bug", terminal: null });
    expect((await lineage.of("B3")).forkedFrom).toEqual({ id: "0123456789abcdef", label: "01234567", terminal: null });
  });

  it("lists 8 forks, newest first, and counts the rest", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`c${i}`, "P", 100 + i));
    const { lineage } = setup(rows);
    const l = await lineage.of("P");
    expect(l.forks.map((f) => f.id)).toEqual(["c9", "c8", "c7", "c6", "c5", "c4", "c3", "c2"]);
    expect(l.more).toBe(2);
    expect(await lineage.counts("P")).toEqual({ parent: 0, forks: 10 });
  });

  it("reads the record again only when its mtime changes", async () => {
    const { lineage, write } = setup([row("B", "A", 5)]);
    await lineage.of("B"); await lineage.of("A"); await lineage.counts("A");
    expect(lineage.reads).toBe(1);
    write([row("B", "A", 5), row("C", "A", 6)], 2000);
    expect((await lineage.of("A")).forks).toHaveLength(2);
    expect(lineage.reads).toBe(2);
  });

  it("is empty without a record", async () => {
    const lineage = makeLineage({ file: () => join(tmpDir("ln-"), "none.tsv"), terminals: () => [] });
    expect(await lineage.of("x")).toEqual({ forkedFrom: null, forks: [], more: 0 });
  });
});

describe("lineage in the peek", () => {
  it("shows the parent with its terminal from the state folder's forks record", async () => {
    const root = tmpDir("ln-");
    const projects = join(root, ".claude", "projects", "-a");
    mkdirSync(projects, { recursive: true });
    const line = (title: string) => JSON.stringify({ type: "ai-title", aiTitle: title }) + "\n";
    writeFileSync(join(projects, "A.jsonl"), line("Parent chat"));
    writeFileSync(join(projects, "B.jsonl"), line("Child chat"));
    const state = join(root, "state");
    mkdirSync(join(state, "herdr-app"), { recursive: true });
    writeFileSync(join(state, "herdr-app", "claude-forks.tsv"), row("B", "A", 5, join(projects, "B.jsonl"), join(projects, "A.jsonl")) + "\n");
    const h = await dataHost({
      env: { XDG_STATE_HOME: state },
      machine: { version: "9.9.9", spaces: [], installed: [], terminals: [
        agent("t2", "claude-code", "/a", "idle", { labels: { "claude.transcript": join(projects, "A.jsonl") } }),
        agent("t3", "claude-code", "/a", "idle", { labels: { "claude.transcript": join(projects, "B.jsonl") } }),
      ] },
    });
    const b = await h.get("/api/agents/testbox/t3/peek");
    expect(b.json.forkedFrom).toEqual({ id: "A", label: "Parent chat", terminal: "t2" });
    const a = await h.get("/api/agents/testbox/t2/peek");
    expect(a.json.forks).toEqual([{ id: "B", label: "Child chat", terminal: "t3" }]);
  });
});
