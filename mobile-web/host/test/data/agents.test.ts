import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { agent } from "../../../app/src/demo/fake-core";
import { createAgents, type Summary } from "../../src/data/agents.ts";
import { tmpDir } from "../helpers.ts";
import { dataHost, waitFor } from "./helpers.ts";

const T0 = "2026-12-01T12:00:00.000Z";
const T1 = "2026-12-01T12:01:00.000Z";
const title = (t: string) => JSON.stringify({ type: "ai-title", aiTitle: t }) + "\n";
const assistant = (text: string) => JSON.stringify({ type: "assistant", timestamp: T0, cwd: "/work/app", gitBranch: "main", message: { model: "claude-opus-5-5", usage: { input_tokens: 41000 }, content: [{ type: "text", text }] } }) + "\n";
const shellStart = (id: string, command: string) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${id}`, name: "Bash", input: { command, run_in_background: true, description: `run ${id}` } }] } }) + "\n" +
  JSON.stringify({ type: "user", timestamp: T0, message: { content: [{ type: "tool_result", tool_use_id: `toolu_${id}` }] }, toolUseResult: { backgroundTaskId: id } }) + "\n";
const shellDone = (id: string, status: string) =>
  JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: T1, content: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<output-file>/x</output-file>\n<status>${status}</status>\n<summary>s</summary>\n</task-notification>` }) + "\n";

const SECRET = "the-reply-text-nobody-should-stream";

async function setup(opts: { pollMs?: number } = {}) {
  const root = tmpDir("ag-");
  const path = join(root, ".claude", "projects", "-work-app", "sess-9.jsonl");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, title("First title") + assistant(SECRET));
  const h = await dataHost({
    features: [(ctx) => { createAgents(ctx, { pollMs: opts.pollMs ?? 30, throttleMs: 10 }); }],
    machine: { version: "9.9.9", spaces: [], installed: [], terminals: [
      agent("t4", "claude-code", "/work/app", "working", { labels: { "claude.transcript": path } }),
      agent("t5", "claude-code", "/work/app", "working", {}),
    ] },
  });
  const s = await h.stream("/api/data/events");
  const summary = () => h.data.hub.get("agent", "testbox/t4") as Summary | undefined;
  return { h, s, path, summary, subDir: join(dirname(path), "sess-9", "subagents") };
}

describe("AgentTracker", () => {
  it("streams a summary with no prompt, reply or recap text, and ignores terminals without a label", async () => {
    const { h, s, summary } = await setup();
    await waitFor(() => summary());
    expect(summary()).toMatchObject({
      session: "sess-9", title: "First title", model: "claude-opus-5-5", modelName: "opus 5.5", context: 41000, contextText: "41k",
      branch: "main", folder: "/work/app", subagents: [], shells: [], running: { subagents: 0, shells: 0 }, lineage: { parent: 0, forks: 0 },
    });
    expect(JSON.stringify(s.events)).not.toContain(SECRET);
    expect(JSON.stringify(h.data.hub.snapshot())).not.toContain(SECRET);
    expect(h.data.hub.keys("agent")).toEqual(["testbox/t4"]);
    await waitFor(() => s.events.some((e) => e.event === "agent"));
    expect(s.events.find((e) => e.event === "agent")!.data.key).toBe("testbox/t4");
  });

  it("shows a subagent when its meta file appears", async () => {
    const { summary, subDir } = await setup();
    await waitFor(() => summary());
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(subDir, "agent-a1.meta.json"), JSON.stringify({ agentType: "Explore", description: "look around" }));
    await waitFor(() => summary()!.subagents.length === 1);
    expect(summary()!.subagents[0]).toMatchObject({ id: "a1", kind: "Explore", description: "look around", state: "running", endedAt: null });
    expect(summary()!.running.subagents).toBe(1);
    writeFileSync(join(subDir, "agent-a1.meta.json"), JSON.stringify({ agentType: "Explore", description: "look around", finished: true }));
    await waitFor(() => summary()!.subagents[0]?.state === "done");
    expect(summary()!.running.subagents).toBe(0);
  });

  it("keeps the parent of nested subagents, and shows an orphan top-level", async () => {
    const { summary, subDir } = await setup();
    await waitFor(() => summary());
    mkdirSync(subDir, { recursive: true });
    const meta = (id: string, toolUseId: string, spawnDepth: number) =>
      writeFileSync(join(subDir, `agent-${id}.meta.json`), JSON.stringify({ agentType: "Explore", description: id, toolUseId, spawnDepth }));
    meta("a1", "toolu_1", 1);
    meta("a2", "toolu_2", 2);
    meta("a3", "toolu_3", 3);
    meta("a9", "toolu_9", 2); // nobody mentions toolu_9: its parent is gone
    const line = (tu: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: tu, name: "Task", input: {} }] } }) + "\n";
    writeFileSync(join(subDir, "agent-a1.jsonl"), line("toolu_2"));
    writeFileSync(join(subDir, "agent-a2.jsonl"), line("toolu_3"));
    writeFileSync(join(subDir, "agent-a3.jsonl"), "");
    await waitFor(() => summary()!.subagents.length === 4);
    const by = (id: string) => summary()!.subagents.find((s) => s.id === id)!;
    expect(by("a1").parent).toBeUndefined();
    expect(by("a2").parent).toBe("a1");
    expect(by("a3").parent).toBe("a2");
    expect("parent" in by("a9")).toBe(false);
    expect(by("a2")).toMatchObject({ kind: "Explore", description: "a2", state: "running" });
  });

  it("follows a background shell from its start to its notification", async () => {
    const { summary, path } = await setup();
    await waitFor(() => summary());
    appendFileSync(path, shellStart("b1", "npm run dev"));
    await waitFor(() => summary()!.shells.length === 1);
    expect(summary()!.shells[0]).toMatchObject({ id: "b1", state: "running", description: "run b1", endedAt: null });
    expect(summary()!.running.shells).toBe(1);
    appendFileSync(path, shellDone("b1", "completed"));
    await waitFor(() => summary()!.shells[0]?.state === "done");
    expect(summary()!.shells[0]!.endedAt).not.toBeNull();
    expect(summary()!.running.shells).toBe(0);
  });

  it("reads again from the top when the file shrinks", async () => {
    const { summary, path } = await setup();
    await waitFor(() => summary());
    appendFileSync(path, shellStart("b2", "sleep 99"));
    await waitFor(() => summary()!.shells.some((x) => x.id === "b2" && x.state === "running"));
    writeFileSync(path, title("Rewritten"));
    await waitFor(() => summary()!.title === "Rewritten");
    expect(summary()!.shells).toEqual([]);
    appendFileSync(path, shellStart("b3", "ls"));
    await waitFor(() => summary()!.shells.map((x) => x.id).join() === "b3");
  });

  it("says agent-gone and stops reading when the terminal ends", async () => {
    const { h, s, summary, path } = await setup();
    await waitFor(() => summary());
    h.fake.finish("t4", 0);
    await waitFor(() => s.events.some((e) => e.event === "agent-gone"));
    expect(s.events.find((e) => e.event === "agent-gone")!.data.key).toBe("testbox/t4");
    expect(summary()).toBeUndefined();
    const agentEvents = () => s.events.filter((e) => e.event.startsWith("agent")).length;
    const before = agentEvents();
    appendFileSync(path, shellStart("b9", "x"));
    await new Promise((r) => setTimeout(r, 150));
    expect(agentEvents()).toBe(before);
  });

  it("drops the agent when its transcript label goes", async () => {
    const { h, s, summary } = await setup();
    await waitFor(() => summary());
    h.fake.find("t4")!.labels = { "claude.transcript": "" };
    h.fake.event("labels", "t4", { labels: { "claude.transcript": "" }, record: h.fake.record(h.fake.find("t4")!) });
    await waitFor(() => s.events.some((e) => e.event === "agent-gone"));
  });
});
