import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agent } from "../../../../app/src/demo/fake-core";
import { createsFeature, createsFor } from "../../../src/data/actions/creates.ts";
import { newSpaceFeature } from "../../../src/data/actions/new-space.ts";
import { ezJobsFeature, ezJobsOf } from "../../../src/data/ez-jobs.ts";
import type { CommandRunner } from "../../../src/runner.ts";
import { waitFor } from "../helpers.ts";
import { scriptedRunner, TOOLS } from "../project-helpers.ts";
import { actionHost, fixture, type Fixture } from "./fixture.ts";

const JOBS = "ez --no-color job list --json";
const REPO_LIST = "ez --no-color repo list --json --sort lru";
const job = (o: Record<string, unknown>) => ({ kind: "create", ...o });
const jobs = (...j: object[]) => JSON.stringify({ dir: "/jobs", jobs: j });
const repo = (path: string, id = "r1") => JSON.stringify([{ id, name: "app", path, is_git: true, default_branch: "main", branch: "main", last_accessed: null, sessions: 1 }]);
const wt = (...entries: [string, string | null][]) => entries.map(([p, b]) => `worktree ${p}\nHEAD abc\n${b ? `branch refs/heads/${b}` : "detached"}\n`).join("\n");

interface Seen { cmd: string; args: string[]; cwd?: string; env?: Record<string, string> }

async function setup(o: { fx?: Fixture; table?: Record<string, any>; features?: any[]; scripts?: any; dirs?: string[] } = {}) {
  const fx = o.fx ?? fixture();
  for (const d of o.dirs ?? ["app", "other", "plain"]) mkdirSync(join(fx.home, d), { recursive: true });
  const base = scriptedRunner({ ...TOOLS, [JOBS]: jobs(), ...(o.table ?? {}) });
  const seen: Seen[] = [];
  // The exec seam runs a command in a folder as `sh -c 'cd "$0" && exec "$@"' <cwd> <cmd> <args>`: unwrap it.
  const runner = (async (cmd: string, args: string[], opts: any) => {
    let cwd: string | undefined = opts?.cwd;
    if (cmd === "sh" && args[0] === "-c" && String(args[1]).startsWith('cd "$0"')) { cwd = args[2]; cmd = args[3]!; args = args.slice(4); }
    seen.push({ cmd, args, cwd, env: opts?.env });
    return base(cmd, args, opts);
  }) as CommandRunner;
  const { h } = await actionHost({ fx, runner, features: o.features ?? [newSpaceFeature], scripts: o.scripts });
  return { h, fx, base, seen, run: () => h.core.callsOf("terminal.run") };
}
const post = (h: any, body: Record<string, unknown>) => h.post("/api/actions/new-space", { requestId: Math.random().toString(36), ...body });

describe("POST /api/actions/new-space: plain folders", () => {
  it("is declared in the snapshot's actions", async () => {
    const { h } = await setup();
    expect((await h.get("/api/data/snapshot")).json.actions).toEqual(["new-space"]);
  });

  it("a folder no space shows: the tile's terminal as a new space (fresh space id, herdr.fresh=phone), answering {terminal, space}", async () => {
    const { h, fx, run } = await setup();
    const r = await post(h, { machine: "testbox", folder: join(fx.home, "plain"), tile: "claude", task: "fix the login test" });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ terminal: "t20", space: expect.stringMatching(/^m/) });
    const [p] = run();
    expect(p.argv.slice(4)).toEqual(["claude", "fix the login test"]);
    expect(p).toMatchObject({ keep: true, cwd: join(fx.home, "plain") });
    expect(p).not.toHaveProperty("on");
    expect(p.labels).toMatchObject({ "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0" });
    expect(p.labels["herdr.tab"]).not.toBe(r.json.space);
    for (const k of ["herdr.placed", "herdr.space.name", "herdr.tab.name", "herdr.space.parent"]) expect(p.labels).not.toHaveProperty(k);
  });

  it("a folder a space already shows: joins it as a new tab, no herdr.fresh; names and parent only when given", async () => {
    const { h, fx, run } = await setup();
    const r = await post(h, { folder: join(fx.home, "app"), tile: "terminal", name: "App", tab: "shell", parent: "s9" });
    expect(r.json.space).toBe("s2");
    expect(run()[0].labels).toMatchObject({ "herdr.space": "s2", "herdr.space.name": "App", "herdr.tab.name": "shell", "herdr.space.parent": "s9" });
    expect(run()[0].labels).not.toHaveProperty("herdr.fresh");
  });

  it("~ is this computer's home; a task for a tile that takes none, a relative path and a missing folder are 400", async () => {
    const { h, fx, run } = await setup();
    expect((await post(h, { folder: "~/plain", tile: "claude" })).status).toBe(200);
    expect(run()[0].cwd).toBe(join(fx.home, "plain"));
    expect(await post(h, { folder: "~/plain", tile: "terminal", task: "x" })).toMatchObject({ status: 400, json: { error: "This choice can't take a first message. Pick an agent, or clear the message." } });
    expect(await post(h, { folder: "plain", tile: "claude" })).toMatchObject({ status: 400, json: { error: "Choose a folder: a full path that starts with / or ~." } });
    expect(await post(h, { folder: join(fx.home, "nope"), tile: "claude" })).toMatchObject({ status: 400, json: { error: "That folder does not exist." } });
    expect((await post(h, { folder: "~/plain", tile: "nope" })).status).toBe(400);
    expect(run()).toHaveLength(1);
  });

  it("an unknown field is 400, the same requestId runs once, and no focus, select or doc.set is ever asked", async () => {
    const { h, fx, run } = await setup();
    expect((await post(h, { folder: join(fx.home, "plain"), tile: "claude", focus: true })).status).toBe(400);
    const body = { requestId: "same", folder: join(fx.home, "plain"), tile: "claude" };
    const a = await h.post("/api/actions/new-space", body);
    const b = await h.post("/api/actions/new-space", body);
    expect(b.json).toEqual(a.json);
    expect(run()).toHaveLength(1);
    expect(h.core.calls.map((c) => c.method).filter((m) => /select|focus|doc\.set/.test(m))).toEqual([]);
  });

  it("a plain space in an ez repo touches it, unawaited", async () => {
    const fx = fixture();
    const { h, seen } = await setup({ fx, table: { [REPO_LIST]: repo(join(fx.home, "plain")), "ez --no-color repo touch r1": "" } });
    expect((await post(h, { folder: join(fx.home, "plain"), tile: "claude" })).status).toBe(200);
    await waitFor(() => seen.some((s) => s.args.join(" ") === "--no-color repo touch r1"));
  });

  it("on a remote machine the terminal starts there (on: devbox), the folder checked with test -d", async () => {
    const execs: any[] = [];
    const { h } = await setup({ scripts: { "machine.exec": (p: any) => { execs.push(p); return p.argv[0] === "test" ? { code: 0 } : { code: 127, stderr: "x" }; } } });
    const r = await post(h, { machine: "devbox", folder: "/home/dev/code", tile: "terminal" });
    expect(r.status).toBe(200);
    expect(execs.find((e) => e.argv[0] === "test")).toMatchObject({ argv: ["test", "-d", "/home/dev/code"], on: "devbox" });
    const [p] = h.core.callsOf("terminal.run");
    expect(p).toMatchObject({ on: "devbox", cwd: "/home/dev/code" });
    expect(p.labels["herdr.space"]).toBe("r1"); // the remote layout's own space shows that folder
    expect(p.labels).not.toHaveProperty("herdr.fresh");
  });

  it("a remote folder that is missing is 400, and a branch on a remote machine is 400 with the shared text", async () => {
    const { h } = await setup({ scripts: { "machine.exec": () => ({ code: 1 }) } });
    expect((await post(h, { machine: "devbox", folder: "/nope", tile: "terminal" })).json.error).toBe("That folder does not exist on devbox.");
    expect(await post(h, { machine: "devbox", folder: "/home/dev/code", tile: "terminal", branch: "x" })).toMatchObject({ status: 400, json: { error: "New branches are made on this computer only." } });
    expect(h.core.callsOf("terminal.run")).toEqual([]);
  });
});

describe("POST /api/actions/new-space: branches", () => {
  const key = (fx: Fixture, extra = "") => `git -C ${join(fx.home, "app")} worktree list --porcelain${extra}`;

  it("an invalid branch answers the shared error and runs nothing", async () => {
    const { h, fx, seen, run } = await setup();
    const r = await post(h, { folder: join(fx.home, "app"), tile: "claude", branch: "bad name" });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/space|branch/i);
    expect(run()).toEqual([]);
    expect(seen.some((s) => s.args.includes("session"))).toBe(false);
  });

  it("a folder outside git is a 400", async () => {
    const { h, fx } = await setup();
    const r = await post(h, { folder: join(fx.home, "plain"), tile: "claude", branch: "feat" });
    expect(r).toMatchObject({ status: 400, json: { error: "This folder is not in a git repository, so it can't have a branch." } });
  });

  it("a new branch of a registered repo: ez --on-create none session new … --background, no EZ_HERDR_BACKEND, answering {creating}", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const create = `ez --no-color --on-create none session new inbox-swipe -r ${main} --json --background`;
    const { h, seen } = await setup({ fx, table: { [key(fx)]: wt([main, "main"]), [REPO_LIST]: repo(main), [create]: JSON.stringify({ id: "job1" }) } });
    const r = await post(h, { folder: main, tile: "claude", task: "go", branch: "inbox-swipe", parent: "s2" });
    expect(r).toMatchObject({ status: 200, json: { creating: "job1", space: expect.stringMatching(/^m/) } });
    const ran = seen.find((s) => s.args.includes("session"))!;
    expect(ran.args).toEqual(["--no-color", "--on-create", "none", "session", "new", "inbox-swipe", "-r", main, "--json", "--background"]);
    expect(ran.cwd).toBe(main);
    expect(JSON.stringify(ran.env ?? {})).not.toContain("EZ_HERDR_BACKEND");
    expect(h.core.callsOf("terminal.run")).toEqual([]); // the terminal waits for the job
    const saved = JSON.parse(readFileSync(join(h.host.state.dir, "data-creates.json"), "utf8")).creates;
    expect(saved).toMatchObject([{ id: "job1", jobId: "job1", repoPath: main, branch: "inbox-swipe", tile: "claude", task: "go", parent: "s2", space: r.json.space }]);
    expect(h.data.hub.get("create", "job1")).toMatchObject({ id: "job1", state: "creating", space: r.json.space });
  });

  it("ez configured with on_create = herdr: the argv still carries --on-create none first", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const create = `ez --no-color --on-create none session new x1 -r ${main} --json --background`;
    const { h, seen } = await setup({ fx, table: { [key(fx)]: wt([main, "main"]), [REPO_LIST]: repo(main), [create]: "{}" } });
    // The runner's environment has an ez config; the host's argv must not depend on it.
    expect((await post(h, { folder: main, tile: "claude", branch: "x1" })).status).toBe(200);
    expect(seen.find((s) => s.args.includes("session"))!.args.slice(0, 3)).toEqual(["--no-color", "--on-create", "none"]);
  });

  it("an unregistered repo: ez add first, then the create", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const create = `ez --no-color --on-create none session new feat -r ${main} --json --background`;
    const { h, seen } = await setup({ fx, table: { [key(fx)]: wt([main, "main"]), [REPO_LIST]: "[]", [`ez --no-color add ${main} --json`]: "{}", [create]: JSON.stringify({ job_id: "j9" }) } });
    const r = await post(h, { folder: main, tile: "claude", branch: "feat" });
    expect(r.json.creating).toBe("j9");
    const order = seen.map((s) => s.args.join(" "));
    expect(order.indexOf(`--no-color add ${main} --json`)).toBeGreaterThan(-1);
    expect(order.indexOf(`--no-color add ${main} --json`)).toBeLessThan(order.findIndex((a) => a.includes("session new")));
  });

  it("a failing ez add is a 502 with ez's last error line and nothing is recorded", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const { h } = await setup({ fx, table: { [key(fx)]: wt([main, "main"]), [REPO_LIST]: "[]", [`ez --no-color add ${main} --json`]: { code: 1, stderr: "ez: not a repo\n" } } });
    const r = await post(h, { folder: main, tile: "claude", branch: "feat" });
    expect(r).toMatchObject({ status: 502, json: { error: "not a repo" } });
    expect(h.data.hub.snapshot().creates).toEqual([]);
  });

  it("a failing create is a 502; ez missing is a 503 naming ez", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const create = `ez --no-color --on-create none session new feat -r ${main} --json --background`;
    const a = await setup({ fx, table: { [key(fx)]: wt([main, "main"]), [REPO_LIST]: repo(main), [create]: { code: 1, stderr: "ez: branch exists\n" } } });
    expect(await post(a.h, { folder: main, tile: "claude", branch: "feat" })).toMatchObject({ status: 502, json: { error: "branch exists" } });

    const fx2 = fixture();
    const main2 = join(fx2.home, "app");
    const { "ez --version": _e, ...noEz } = TOOLS;
    const b = await setup({ fx: fx2, table: { [key(fx2)]: wt([main2, "main"]) } });
    b.base.table = { ...noEz, [key(fx2)]: wt([main2, "main"]) };
    const r = await post(b.h, { folder: main2, tile: "claude", branch: "feat" });
    expect(r).toMatchObject({ status: 503, json: { unavailable: "ez" } });
  });

  it("a branch with a space answers {focus}; a branch with a checkout starts there as a new space", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    const other = join(fx.home, "other");
    const list = wt([main, "main"], [other, "fix-a"], [join(fx.home, "plain"), "fix-b"]);
    const { h, run } = await setup({ fx, table: { [key(fx)]: list, [REPO_LIST]: repo(main) } });
    const open = await post(h, { folder: main, tile: "claude", branch: "fix-a" });
    expect(open.json).toEqual({ focus: "s3", space: "s3" }); // s3 shows `other`
    expect(run()).toEqual([]);
    const made = await post(h, { folder: main, tile: "terminal", branch: "fix-b" });
    expect(made.status).toBe(200);
    expect(run()[0]).toMatchObject({ cwd: join(fx.home, "plain") });
    expect(run()[0].labels["herdr.fresh"]).toBe("phone");
  });
});

describe("create completion", () => {
  const FEATURES = [ezJobsFeature, createsFeature, newSpaceFeature];

  async function started(o: { seed?: object[]; fx?: Fixture } = {}) {
    const fx = o.fx ?? fixture();
    const main = join(fx.home, "app");
    const create = `ez --no-color --on-create none session new feat -r ${main} --json --background`;
    const seed = (ctx: any) => { if (o.seed) ctx.host.state.file("data-creates.json", { default: () => ({}) }).save({ creates: o.seed }); };
    const t = await setup({ fx, features: [seed, ...FEATURES], table: { [`git -C ${main} worktree list --porcelain`]: wt([main, "main"]), [REPO_LIST]: repo(main), [create]: JSON.stringify({ id: "job1" }) } });
    await ezJobsOf(t.h.host)!.refresh(); // seeds ez-jobs: what ended before now is not news
    return { ...t, main };
  }
  const finish = async (t: Awaited<ReturnType<typeof started>>, ...j: object[]) => { t.base.table[JOBS] = jobs(...j); await ezJobsOf(t.h.host)!.refresh(); };

  it("ready: the terminal starts in the made path with the task, as a new space with herdr.fresh=phone, and `create` says ready", async () => {
    const t = await started();
    const s = await t.h.stream("/api/data/events");
    const r = await post(t.h, { folder: t.main, tile: "claude", task: "go", branch: "feat", name: "Feat", tab: "agent", parent: "s2" });
    t.base.table[JOBS] = jobs(job({ id: "job1", status: "running", session_name: "feat", repo_path: t.main }));
    await ezJobsOf(t.h.host)!.refresh();
    expect(t.run()).toEqual([]);
    await finish(t, job({ id: "job1", status: "done", session_name: "feat", repo_path: t.main, path: "/w/app-wt/feat" }));
    await waitFor(() => t.run().length === 1);
    const [p] = t.run();
    expect(p.argv.slice(4)).toEqual(["claude", "go"]);
    expect(p).toMatchObject({ cwd: "/w/app-wt/feat", keep: true });
    expect(p.labels).toMatchObject({ "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0", "herdr.space.name": "Feat", "herdr.tab.name": "agent", "herdr.space.parent": "s2" });
    for (const k of ["herdr.placed"]) expect(p.labels).not.toHaveProperty(k);
    await waitFor(() => (t.h.data.hub.get("create", "job1") as any)?.state === "ready");
    expect(t.h.data.hub.get("create", "job1")).toMatchObject({ id: "job1", state: "ready", space: r.json.space, name: "Feat", terminal: "t20" });
    await waitFor(() => s.events.some((e) => e.event === "create" && e.data.value?.state === "ready"));
    expect(t.h.core.calls.map((c) => c.method).filter((m) => /select|focus|doc\.set/.test(m))).toEqual([]);
    // reading again reports nothing more
    await ezJobsOf(t.h.host)!.refresh();
    expect(t.run()).toHaveLength(1);
  });

  it("failed: `create` says failed with ez's error and no terminal starts", async () => {
    const t = await started();
    await post(t.h, { folder: t.main, tile: "claude", branch: "feat" });
    await finish(t, job({ id: "job1", status: "failed", session_name: "feat", repo_path: t.main, error: "branch exists", log: "/jobs/job1.log" }));
    await waitFor(() => (t.h.data.hub.get("create", "job1") as any)?.state === "failed");
    expect(t.h.data.hub.get("create", "job1")).toMatchObject({ state: "failed", error: "branch exists", log: "/jobs/job1.log" });
    expect(t.run()).toEqual([]);
    expect(JSON.parse(readFileSync(join(t.h.host.state.dir, "data-creates.json"), "utf8")).creates).toEqual([]);
  });

  it("a job that no create of the host names starts nothing", async () => {
    const t = await started();
    await finish(t, job({ id: "other", status: "done", session_name: "x", repo_path: "/w/x", path: "/w/x-wt" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(t.run()).toEqual([]);
  });

  it("a restart mid-create: the saved create is pending again and the terminal starts when its job finishes", async () => {
    const fx = fixture();
    const rec = { id: "job7", jobId: "job7", repoPath: join(fx.home, "app"), branch: "feat", tile: "claude", argv: ["sh", "-c", "x", "sh", "claude"], space: "mSAVED", device: null, at: Date.now() - 3600_000 };
    const t = await started({ fx, seed: [rec] });
    expect(t.h.data.hub.get("create", "job7")).toMatchObject({ state: "creating", space: "mSAVED" });
    await finish(t, job({ id: "job7", status: "done", session_name: "feat", repo_path: rec.repoPath, path: "/w/wt" }));
    await waitFor(() => t.run().length === 1);
    expect(t.run()[0]).toMatchObject({ argv: rec.argv, cwd: "/w/wt" });
    expect(t.run()[0].labels).toMatchObject({ "herdr.space": "mSAVED", "herdr.fresh": "phone" });
  });

  it("a create without a job id from ez is matched by repo and branch", async () => {
    const fx = fixture();
    const rec = { id: "c-1", jobId: null, repoPath: join(fx.home, "app"), branch: "feat", tile: "terminal", argv: ["sh"], space: "mS", device: null, at: Date.now() };
    const t = await started({ fx, seed: [rec] });
    await finish(t, job({ id: "jx", status: "done", session_name: "feat", repo_path: rec.repoPath, path: "/w/wt" }));
    await waitFor(() => t.run().length === 1);
    expect(createsFor(t.h.host)!.find({ id: "jx", name: "feat", repoPath: rec.repoPath })?.id).toBe("c-1");
  });

  it("expiry: a create older than 24 h is dropped at start, its job starts nothing", async () => {
    const fx = fixture();
    const old = { id: "job8", jobId: "job8", repoPath: join(fx.home, "app"), branch: "feat", tile: "claude", argv: ["sh"], space: "mOLD", device: null, at: Date.now() - 25 * 3600_000 };
    const fresh = { ...old, id: "job9", jobId: "job9", space: "mNEW", at: Date.now() - 23 * 3600_000 };
    const t = await started({ fx, seed: [old, fresh] });
    expect(t.h.data.hub.get("create", "job8")).toBeUndefined();
    expect(t.h.data.hub.get("create", "job9")).toMatchObject({ state: "creating" });
    expect(JSON.parse(readFileSync(join(t.h.host.state.dir, "data-creates.json"), "utf8")).creates.map((r: any) => r.id)).toEqual(["job9"]);
    await finish(t, job({ id: "job8", status: "done", session_name: "feat", repo_path: old.repoPath, path: "/w/old" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(t.run()).toEqual([]);
  });

  it("a terminal that cannot start marks the create failed with the core's message", async () => {
    const fx = fixture();
    const rec = { id: "job5", jobId: "job5", repoPath: join(fx.home, "app"), branch: "feat", tile: "claude", argv: ["sh"], space: "mS", device: null, at: Date.now() };
    const fail = (): never => { throw new Error("no such directory"); };
    const seed = (ctx: any) => ctx.host.state.file("data-creates.json", { default: () => ({}) }).save({ creates: [rec] });
    const t = await setup({ fx, features: [seed, ...FEATURES], scripts: { "terminal.run": fail } });
    await ezJobsOf(t.h.host)!.refresh();
    t.base.table[JOBS] = jobs(job({ id: "job5", status: "done", session_name: "feat", repo_path: rec.repoPath, path: "/w/gone" }));
    await ezJobsOf(t.h.host)!.refresh();
    await waitFor(() => (t.h.data.hub.get("create", "job5") as any)?.state === "failed");
    expect(t.h.data.hub.get("create", "job5")).toMatchObject({ error: expect.stringContaining("no such directory") });
  });
});
