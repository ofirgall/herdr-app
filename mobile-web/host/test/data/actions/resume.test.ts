import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { agent } from "../../../../app/src/demo/fake-core";
import { resumeFeature } from "../../../src/data/actions/resume.ts";
import { chatsCache } from "../../../src/data/chats.ts";
import { TRANSCRIPT_PARENT, actionHost, fixture, type Fixture } from "./fixture.ts";

beforeEach(() => chatsCache.clear());

const ID = "11111111-2222-4333-8444-555555555555";
const chat = (id: string, o: Record<string, unknown> = {}) => ({
  id, machine: "testbox", terminal: null, account: "default", at: null, agent: "claude", directory: "/nowhere",
  resume_command: ["claude", "--resume", id], ...o,
});
const post = (h: any, body: Record<string, unknown>) => h.post("/api/actions/resume", { requestId: Math.random().toString(36), machine: "testbox", ...body });
const ENV = "/home/dev\n/home/dev/.local/state\n";

async function local(o: { fx?: Fixture; modes?: string } = {}) {
  const fx = o.fx ?? fixture();
  for (const d of ["app", "other", "plain"]) mkdirSync(join(fx.home, d), { recursive: true });
  if (o.modes !== undefined) {
    mkdirSync(join(fx.home, ".local", "state", "herdr-app"), { recursive: true });
    writeFileSync(join(fx.home, ".local", "state", "herdr-app", "claude-sessions.tsv"), o.modes);
  }
  const { h } = await actionHost({ fx, features: [resumeFeature] });
  return { h, fx, run: () => h.core.callsOf("terminal.run") };
}

/** devbox: its home /home/dev, the folders in `dirs` exist, `tsv` is its claude-sessions.tsv (null: no such file). */
async function remote(o: { dirs?: string[]; tsv?: string | null; env?: string | null; fx?: Fixture } = {}) {
  const dirs = new Set(o.dirs ?? ["/home/dev/code", "/home/dev/other"]);
  const execs: any[] = [];
  const reads: any[] = [];
  const fx = o.fx ?? fixture();
  const { h } = await actionHost({
    fx, features: [resumeFeature],
    scripts: {
      "machine.exec": (p: any) => {
        execs.push(p);
        if (p.argv[0] === "test") return { code: dirs.has(p.argv[2]) ? 0 : 1 };
        return o.env === null ? { code: 127, stderr: "x" } : o.env ?? ENV;
      },
      "file.read": (p: any) => { reads.push(p); if (o.tsv == null) throw new Error("no such file"); return o.tsv; },
    },
  });
  return { h, fx, execs, reads, run: () => h.core.callsOf("terminal.run") };
}

describe("POST /api/actions/resume: this computer", () => {
  it("is declared in the snapshot's actions", async () => {
    const { h } = await local();
    expect((await h.get("/api/data/snapshot")).json.actions).toEqual(["resume"]);
  });

  it("an id that is not in the recent results is 404 (the key includes the machine)", async () => {
    const { h, run } = await local();
    expect(await post(h, { id: ID })).toMatchObject({ status: 404 });
    chatsCache.set(chat(ID, { machine: "devbox" }));
    expect((await post(h, { id: ID })).status).toBe(404);
    expect(run()).toEqual([]);
  });

  it("no resume command is a 409 naming the agent", async () => {
    const { h, run } = await local();
    chatsCache.set(chat(ID, { agent: "pi", resume_command: [] }));
    expect(await post(h, { id: ID })).toMatchObject({ status: 409, json: { error: "fr has no resume command for pi" } });
    expect(run()).toEqual([]);
  });

  it("a chat already running here answers {machine, focus} and starts nothing", async () => {
    const { h, run } = await local();
    chatsCache.set(chat(TRANSCRIPT_PARENT));
    expect(await post(h, { id: TRANSCRIPT_PARENT })).toMatchObject({ status: 200, json: { machine: "testbox", focus: "t3" } });
    expect(run()).toEqual([]);
  });

  it("not running: fr's command wrapped as a kv sidekick (the default), in the chat's folder, as a new space marked fresh", async () => {
    const { h, fx, run } = await local();
    chatsCache.set(chat(ID, { directory: join(fx.home, "plain") }));
    const r = await post(h, { id: ID });
    expect(r).toMatchObject({ status: 200, json: { machine: "testbox", terminal: "t20", space: expect.stringMatching(/^m/) } });
    const [p] = run();
    expect(p.argv.slice(4)).toEqual(["kv", "--ai", "--", "claude", "--resume", ID]);
    expect(p).toMatchObject({ keep: true, cwd: join(fx.home, "plain") });
    expect(p).not.toHaveProperty("on");
    expect(p.labels).toMatchObject({ "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0" });
    expect(p.labels["herdr.tab"]).not.toBe(r.json.space);
    for (const k of ["herdr.placed", "herdr.space.name", "herdr.tab.name"]) expect(p.labels).not.toHaveProperty(k);
  });

  it("a chat recorded as bare keeps fr's command; other agents keep it too", async () => {
    const { h, fx, run } = await local({ modes: `${ID}\tbare\n` });
    chatsCache.set(chat(ID, { directory: join(fx.home, "plain") }));
    chatsCache.set(chat("codex-1", { agent: "codex", directory: join(fx.home, "plain"), resume_command: ["codex", "resume", "codex-1"] }));
    await post(h, { id: ID });
    await post(h, { id: "codex-1" });
    expect(run()[0].argv.slice(4)).toEqual(["claude", "--resume", ID]);
    expect(run()[1].argv.slice(4)).toEqual(["codex", "resume", "codex-1"]);
  });

  it("a folder some space shows joins that space as a new tab (no herdr.fresh); a missing chat folder falls back to home", async () => {
    const { h, fx, run } = await local();
    chatsCache.set(chat(ID, { directory: join(fx.home, "app") }));
    const joined = await post(h, { id: ID });
    expect(joined.json.space).toBe("s2");
    expect(run()[0].labels).not.toHaveProperty("herdr.fresh");
    chatsCache.set(chat("gone", { directory: join(fx.home, "removed"), resume_command: ["claude", "--resume", "gone"] }));
    await post(h, { id: "gone" });
    expect(run()[1].cwd).toBe(fx.home);
  });

  it("a requested folder replaces the chat's; outside home or missing is 400 and starts nothing", async () => {
    const { h, fx, run } = await local();
    chatsCache.set(chat(ID, { directory: join(fx.home, "plain") }));
    expect((await post(h, { id: ID, folder: join(fx.home, "other") })).status).toBe(200);
    expect(run()[0].cwd).toBe(join(fx.home, "other"));
    expect(await post(h, { id: ID, folder: "/etc" })).toMatchObject({ status: 400 });
    expect(await post(h, { id: ID, folder: `${fx.home}/../escape` })).toMatchObject({ status: 400 });
    expect(await post(h, { id: ID, folder: join(fx.home, "missing") })).toMatchObject({ status: 400, json: { error: "That folder does not exist on testbox." } });
    expect(run()).toHaveLength(1);
  });

  it("the same requestId resumes once; an unknown field is 400; an unknown machine is 404", async () => {
    const { h, fx, run } = await local();
    chatsCache.set(chat(ID, { directory: join(fx.home, "plain") }));
    const body = { requestId: "r", machine: "testbox", id: ID };
    const a = await h.post("/api/actions/resume", body);
    expect((await h.post("/api/actions/resume", body)).json).toEqual(a.json);
    expect(run()).toHaveLength(1);
    expect((await post(h, { id: ID, extra: "x" })).status).toBe(400);
    expect((await post(h, { id: ID, machine: "nope" })).status).toBe(404);
    expect(h.core.calls.map((c) => c.method).filter((m) => /select|focus|doc\.set/.test(m))).toEqual([]);
  });
});

describe("POST /api/actions/resume: a remote machine", () => {
  const rchat = (id: string, o: Record<string, unknown> = {}) => chat(id, { machine: "devbox", directory: "/home/dev/other", ...o });
  const rpost = (h: any, body: Record<string, unknown>) => post(h, { machine: "devbox", ...body });

  it("starts the resume command on devbox (on: devbox) in the chat's folder there, as a new space of devbox", async () => {
    const { h, execs, run } = await remote();
    chatsCache.set(rchat(ID));
    const r = await rpost(h, { id: ID });
    expect(r).toMatchObject({ status: 200, json: { machine: "devbox", terminal: expect.stringMatching(/t20/), space: expect.stringMatching(/^m/) } });
    const [p] = run();
    expect(p).toMatchObject({ on: "devbox", cwd: "/home/dev/other", keep: true });
    expect(p.argv.slice(4)).toEqual(["kv", "--ai", "--", "claude", "--resume", ID]); // no tsv on devbox: no modes, sidekick
    expect(p.labels).toMatchObject({ "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0" });
    expect(execs.find((e) => e.argv[0] === "test")).toMatchObject({ argv: ["test", "-d", "/home/dev/other"], on: "devbox" });
  });

  it("the modes come from devbox's own claude-sessions.tsv (file.read {on}), not this computer's", async () => {
    const { h, reads, run } = await remote({ tsv: `${ID}\tbare\n` });
    chatsCache.set(rchat(ID));
    await rpost(h, { id: ID });
    expect(reads).toEqual([{ path: "/home/dev/.local/state/herdr-app/claude-sessions.tsv", on: "devbox" }]);
    expect(run()[0].argv.slice(4)).toEqual(["claude", "--resume", ID]); // bare: fr's command kept
  });

  it("a missing claude-sessions.tsv on devbox means no modes recorded (kv sidekick), not an error", async () => {
    const { h, run } = await remote({ tsv: null });
    chatsCache.set(rchat(ID));
    expect((await rpost(h, { id: ID })).status).toBe(200);
    expect(run()[0].argv.slice(4)[0]).toBe("kv");
  });

  it("a folder some devbox space shows joins it (its own layout), without herdr.fresh", async () => {
    const { h, run } = await remote();
    chatsCache.set(rchat(ID, { directory: "/home/dev/code" }));
    expect((await rpost(h, { id: ID })).json.space).toBe("r1");
    expect(run()[0].labels).not.toHaveProperty("herdr.fresh");
    expect(run()[0].on).toBe("devbox");
  });

  it("a chat running on devbox answers {machine, focus} and starts nothing; the same id running on this computer does not count", async () => {
    const fx = fixture();
    const rec = fx.machine.terminals.find((t) => t.address === "devbox/t8")!;
    rec.labels = { ...rec.labels, "claude.transcript": `/home/dev/.claude/projects/-code/${ID}.jsonl` };
    const { h, run } = await remote({ fx });
    chatsCache.set(rchat(ID));
    const r = await rpost(h, { id: ID });
    expect(r).toMatchObject({ status: 200, json: { machine: "devbox", focus: "devbox/t8" } });
    expect(run()).toEqual([]);
    // a local terminal running a chat of the same id is not devbox's
    const fx2 = fixture();
    fx2.machine.terminals.push(agent("t30", "claude-code", "/x", "idle", { labels: { "claude.transcript": `/x/${ID}.jsonl` } }));
    const b = await remote({ fx: fx2 });
    chatsCache.set(rchat(ID));
    expect((await rpost(b.h, { id: ID })).json.terminal).toBeDefined();
  });

  it("a requested folder that exists on devbox under its home replaces the chat's; the check runs on devbox", async () => {
    const { h, execs, run } = await remote();
    chatsCache.set(rchat(ID));
    expect((await rpost(h, { id: ID, folder: "/home/dev/code" })).status).toBe(200);
    expect(run()[0].cwd).toBe("/home/dev/code");
    expect(execs.filter((e) => e.argv[0] === "test").every((e) => e.on === "devbox")).toBe(true);
  });

  it("a requested folder outside devbox's home or missing there is 400 and nothing starts", async () => {
    const { h, run } = await remote();
    chatsCache.set(rchat(ID));
    expect(await rpost(h, { id: ID, folder: "/etc" })).toMatchObject({ status: 400 });
    expect(await rpost(h, { id: ID, folder: "/home/dev/missing" })).toMatchObject({ status: 400, json: { error: "That folder does not exist on devbox." } });
    expect(await rpost(h, { id: ID, folder: "/home/dev/../root" })).toMatchObject({ status: 400 });
    expect(run()).toEqual([]);
  });

  it("a chat folder that is gone on devbox falls back to devbox's home", async () => {
    const { h, run } = await remote({ dirs: [] });
    chatsCache.set(rchat(ID, { directory: "/home/dev/removed" }));
    await rpost(h, { id: ID });
    expect(run()[0]).toMatchObject({ cwd: "/home/dev", on: "devbox" });
  });

  it("devbox's home cannot be learned: 503, nothing starts", async () => {
    const { h, run } = await remote({ env: null });
    chatsCache.set(rchat(ID));
    expect((await rpost(h, { id: ID })).status).toBe(503);
    expect(run()).toEqual([]);
  });
});

describe("a deleted worktree on devbox", () => {
  const GONE = "/home/dev/code/.ez/api/sqlite-store";
  const REFS = "refs/heads/main\nrefs/heads/sqlite-store\nrefs/remotes/origin/sqlite-store\nrefs/remotes/origin/main\n";
  /** devbox with its repo /home/dev/code/api; `fail` makes the worktree command fail; `made` records what ran. */
  async function devbox(o: { fail?: boolean; repo?: boolean } = {}) {
    const created = new Set<string>();
    const ran: any[] = [];
    const fx = fixture();
    const { h } = await actionHost({
      fx, features: [resumeFeature],
      scripts: {
        "machine.exec": (p: any) => {
          const k = p.argv.join(" ");
          ran.push({ k, cwd: p.cwd, on: p.on });
          if (p.argv[0] === "test") return { code: created.has(p.argv[2]) || p.argv[2] === "/home/dev/code/api" ? 0 : 1 };
          if (p.argv[0] === "sh") return ENV;
          if (k.includes("for-each-ref")) return REFS;
          if (k.includes("--is-inside-work-tree")) return { code: o.repo === false ? 128 : 0, stdout: "true\n" };
          if (p.argv[0] === "git" && p.argv[1] === "worktree") {
            if (o.fail) return { code: 128, stderr: "fatal: 'sqlite-store' is already checked out\n" };
            created.add(GONE);
            return { code: 0 };
          }
          return { code: 127 };
        },
        "file.read": () => { throw new Error("none"); },
      },
    });
    return { h, ran, run: () => h.core.callsOf("terminal.run") };
  }
  const gone = (h: any) => chatsCache.set(chat(ID, { machine: "devbox", directory: GONE }));

  it("GET /api/chats/worktree lists the branch choices that exist", async () => {
    const { h } = await devbox();
    gone(h);
    const r = await h.get(`/api/chats/worktree?machine=devbox&id=${ID}`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ machine: "devbox", gone: true, folder: GONE });
    expect(r.json.plan.choices.map((c: any) => c.label)).toEqual(["Local branch sqlite-store", "origin/sqlite-store", "New branch from main", "Another ref…"]);
    expect(r.json.plan).toMatchObject({ root: GONE, repo: "/home/dev/code/api", name: "sqlite-store" });
  });

  it("a folder that exists, or one that was no worktree, has no plan", async () => {
    const { h } = await devbox();
    chatsCache.set(chat(ID, { machine: "devbox", directory: "/home/dev/code/api" }));
    expect((await h.get(`/api/chats/worktree?machine=devbox&id=${ID}`)).json).toMatchObject({ gone: false, plan: null });
    chatsCache.set(chat(ID, { machine: "devbox", directory: "/home/dev/vanished" }));
    expect((await h.get(`/api/chats/worktree?machine=devbox&id=${ID}`)).json).toMatchObject({ gone: true, plan: null });
  });

  it("resuming with a choice recreates the worktree on devbox first, then runs the chat in it as a new space under the repo's space", async () => {
    const { h, ran, run } = await devbox();
    gone(h);
    const r = await post(h, { machine: "devbox", id: ID, worktree: "local" });
    expect(r.status).toBe(200);
    const made = ran.find((x) => x.k.startsWith("git worktree add"));
    expect(made).toMatchObject({ k: `git worktree add ${GONE} sqlite-store`, cwd: "/home/dev/code/api", on: "devbox" });
    expect(run()).toHaveLength(1);
    expect(run()[0]).toMatchObject({ cwd: GONE, on: "devbox" });
    expect(ran.indexOf(made)).toBeLessThan(ran.findIndex((x) => x.k.startsWith("test") && x.k.endsWith(GONE) && ran.indexOf(x) > ran.indexOf(made)));
  });

  it("a failing git command is a 409 with git's words and nothing is resumed", async () => {
    const { h, run } = await devbox({ fail: true });
    gone(h);
    const r = await post(h, { machine: "devbox", id: ID, worktree: "local" });
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("already checked out");
    expect(run()).toEqual([]);
  });

  it("an unusable typed ref is a 400, and a missing repository a 409; nothing runs", async () => {
    const a = await devbox();
    gone(a.h);
    expect((await post(a.h, { machine: "devbox", id: ID, worktree: "ref", ref: "--bad" })).status).toBe(400);
    const b = await devbox({ repo: false });
    gone(b.h);
    expect((await post(b.h, { machine: "devbox", id: ID, worktree: "local" })).status).toBe(409);
    expect(a.run().concat(b.run())).toEqual([]);
  });
});
