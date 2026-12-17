import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { agent } from "../../../app/src/demo/fake-core";
import { makePeeker, TEXT_MAX, transcriptPath } from "../../src/data/peek.ts";
import { tmpDir } from "../helpers.ts";
import { dataHost } from "./helpers.ts";

const fx = (name: string) => join(import.meta.dirname, "fixtures", name);

function transcript(root: string, folder: string, fixture: string, id = "sess-1"): string {
  const p = join(root, ".claude", "projects", folder, `${id}.jsonl`);
  mkdirSync(dirname(p), { recursive: true });
  copyFileSync(fx(fixture), p);
  return p;
}

const claude = (address: string, path?: string) =>
  agent(address, "claude-code", "/work/app", "idle", { labels: path ? { "claude.transcript": path } : {} });

describe("peek route", () => {
  it("answers the full field set from the transcript tail", async () => {
    const root = tmpDir("pk-");
    const path = transcript(root, "-work-app", "transcript-full.jsonl");
    const h = await dataHost({ machine: { version: "9.9.9", terminals: [claude("t4", path)], spaces: [], installed: [] } });
    const r = await h.get("/api/agents/testbox/t4/peek");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      available: true,
      title: "Fix the login bug",
      prompt: "please fix the login bug",
      reply: "Done. I changed auth.ts and tests pass.",
      recap: "Recap: login fixed.",
      model: "claude-opus-5-5[1m]",
      modelName: "opus 5.5",
      context: 203003,
      contextText: "203k",
      cwd: "/work/app",
      branch: "fix/login",
      replyAt: Date.parse("2026-12-01T10:00:30.000Z"),
      recapAt: Date.parse("2026-12-01T10:05:00.000Z"),
      truncated: false,
      forkedFrom: null,
      forks: [],
      more: 0,
    });
    expect(typeof r.json.readAt).toBe("number");
    for (const k of ["title", "prompt", "reply", "recap", "model", "modelName", "context", "contextText", "cwd", "branch", "replyAt", "recapAt", "readAt"]) expect(r.json).toHaveProperty(k);
  });

  it("leaves out a recap older than the last reply", async () => {
    const root = tmpDir("pk-");
    const path = transcript(root, "-work-app", "transcript-stale-recap.jsonl");
    const h = await dataHost({ machine: { version: "9.9.9", terminals: [claude("t4", path)], spaces: [], installed: [] } });
    const r = await h.get("/api/agents/testbox/t4/peek");
    expect(r.json.reply).toBe("Did the next thing.");
    expect(r.json.recap).toBeNull();
    expect(r.json.branch).toBeNull();
  });

  it("reads the newest same-named transcript of a sibling folder when the labeled one moved", async () => {
    const root = tmpDir("pk-");
    const old = join(root, ".claude", "projects", "-work-app", "sess-1.jsonl");
    mkdirSync(dirname(old), { recursive: true });
    const older = transcript(root, "-work-app-wt-a", "transcript-stale-recap.jsonl");
    const newer = transcript(root, "-work-app-wt-b", "transcript-full.jsonl");
    utimesSync(older, 1000, 1000);
    utimesSync(newer, 2000, 2000);
    const h = await dataHost({ machine: { version: "9.9.9", terminals: [claude("t4", old)], spaces: [], installed: [] } });
    const r = await h.get("/api/agents/testbox/t4/peek");
    expect(r.json.available).toBe(true);
    expect(r.json.title).toBe("Fix the login bug");
  });

  it("answers no-transcript without a label (or with a path it will not read), remote for another machine", async () => {
    const h = await dataHost({
      machine: { version: "9.9.9", terminals: [claude("t4"), claude("t5", "/etc/passwd"), claude("t6", "/home/x/.claude/projects/../../secret.jsonl")], spaces: [], installed: [] },
    });
    for (const a of ["t4", "t5", "t6"]) {
      const r = await h.get(`/api/agents/testbox/${a}/peek`);
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ available: false, reason: "no-transcript" });
    }
    const remote = await h.get("/api/agents/laptop/t4/peek");
    expect(remote.json).toEqual({ available: false, reason: "remote" });
    expect((await h.get("/api/agents/testbox/t99/peek")).status).toBe(404);
  });

  it("cuts long text to 8,000 characters and says so", async () => {
    const root = tmpDir("pk-");
    const path = join(root, ".claude", "projects", "-a", "big.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    const reply = "x".repeat(TEXT_MAX + 500);
    writeFileSync(path, JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:00.000Z", message: { content: [{ type: "text", text: reply }] } }) + "\n");
    const h = await dataHost({ machine: { version: "9.9.9", terminals: [claude("t4", path)], spaces: [], installed: [] } });
    const r = await h.get("/api/agents/testbox/t4/peek");
    expect(r.json.reply).toHaveLength(TEXT_MAX);
    expect(r.json.truncated).toBe(true);
  });
});

describe("peeker", () => {
  it("two concurrent requests make one read, and an unchanged file is not read again", async () => {
    const root = tmpDir("pk-");
    const path = transcript(root, "-work-app", "transcript-full.jsonl");
    let opens = 0;
    const fs = { ...nodeFs, open: (async (...a: Parameters<typeof nodeFs.open>) => { opens++; return nodeFs.open(...a); }) as typeof nodeFs.open };
    const p = makePeeker({ fs });
    const [a, b] = await Promise.all([p.facts(path), p.facts(path)]);
    expect(opens).toBe(1);
    expect(a).toBe(b);
    await p.facts(path);
    expect(opens).toBe(1);
    writeFileSync(path, "\n" + JSON.stringify({ type: "ai-title", aiTitle: "New" }) + "\n", { flag: "a" });
    expect((await p.facts(path))?.title).toBe("New");
    expect(opens).toBe(2);
  });

  it("only reads transcripts inside a projects folder", () => {
    expect(transcriptPath("/h/.claude/projects/-a/x.jsonl")).toBe("/h/.claude/projects/-a/x.jsonl");
    expect(transcriptPath("relative/projects/x.jsonl")).toBeNull();
    expect(transcriptPath("/h/projects/x.txt")).toBeNull();
    expect(transcriptPath("/h/other/x.jsonl")).toBeNull();
  });
});
