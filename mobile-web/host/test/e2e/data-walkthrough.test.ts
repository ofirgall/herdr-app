/**
 * The host's data side end to end (change mobile-host-data, task 8.1), in one process: a real Host
 * with pairing and the data module, a FakeCore wrapped by `scriptedCore`, a paired device, a scripted
 * command runner (no real ez, fr, gh or git), a remote machine answered through `machine.exec {on}`,
 * and a stub push sender. The `it`s share one setup and run in order:
 *
 *   snapshot -> SSE events -> peek -> chats on three machines (one without fr: a hint) ->
 *   new space with a new branch (creating -> ez job done -> terminal with herdr.fresh=phone) ->
 *   resume on the remote machine -> fork (a tab) -> watch -> command-done push.
 *
 * Nothing the host does here writes a document or asks for focus.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { features as defaultFeatures, type DataFeature } from "../../src/data/features.ts";
import { chatsCache } from "../../src/data/chats.ts";
import { ezJobsOf } from "../../src/data/ez-jobs.ts";
import { CommandWatcher } from "../../src/push/commands.ts";
import { registerJobNotifier } from "../../src/push/jobs.ts";
import { Notifier } from "../../src/push/notifier.ts";
import type { PushPayload, Urgency } from "../../src/push/send.ts";
import { PushStore } from "../../src/push/store.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { TRANSCRIPT_PARENT, fixture } from "../data/actions/fixture.ts";
import { dataHost, waitFor, type DataHostHarness, type OpenStream } from "../data/helpers.ts";
import { gitReads, scriptedRunner, TOOLS } from "../data/project-helpers.ts";

const JOBS = "ez --no-color job list --json";
const REPO_LIST = "ez --no-color repo list --json --sort lru";
const ENV = "/home/dev\n/home/dev/.local/state\n";
const REMOTE_RUNNING = "bbbbbbbb-0000-4000-8000-000000000002";
const LOCAL_OTHER = "cccccccc-0000-4000-8000-000000000003";
const REMOTE_OLD = "dddddddd-0000-4000-8000-000000000004";

const session = (id: string, directory: string, extra: Record<string, unknown> = {}) => ({
  id, agent: "claude", directory, account: "default", title: `chat ${id.slice(0, 4)}`, message_count: 4,
  resume_command: ["claude", "--resume", id], ...extra,
});
const found = (sessions: unknown[]) => JSON.stringify({ sessions, meta: { total: sessions.length } });
const jobs = (...j: object[]) => JSON.stringify({ dir: "/jobs", jobs: j });
const worktreeList = (main: string) => `worktree ${main}\nHEAD abc\nbranch refs/heads/main\n`;
const transcriptLines =
  JSON.stringify({ type: "ai-title", aiTitle: "Fix the login bug" }) + "\n" +
  JSON.stringify({ type: "user", timestamp: "2026-12-01T10:00:00.000Z", cwd: "/work/app", gitBranch: "main", message: { role: "user", content: "please fix the login bug" } }) + "\n" +
  JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:30.000Z", cwd: "/work/app", gitBranch: "main", message: { model: "claude-opus-5-5", usage: { input_tokens: 41000 }, content: [{ type: "text", text: "Done. I changed auth.ts." }] } }) + "\n";

interface Sent { deviceId: string; payload: PushPayload; urgency: Urgency }

describe("host data walkthrough", () => {
  let h: DataHostHarness;
  let s: OpenStream;
  let home: string;
  let app: string;
  const sent: Sent[] = [];
  const execLog: { argv: string[]; on?: string }[] = [];
  let table!: ReturnType<typeof scriptedRunner>;
  let newSpaceId = "";
  const seen = (name: string) => s.events.filter((e) => e.event === name);

  const setup = async () => {
    chatsCache.clear();
    const fx = fixture();
    home = fx.home;
    app = join(home, "app");
    for (const d of ["app", "other", "plain"]) mkdirSync(join(home, d), { recursive: true });
    mkdirSync(join(fx.transcript, ".."), { recursive: true });
    writeFileSync(fx.transcript, transcriptLines);
    // devbox runs a Claude chat (its own id); "bare" is a machine without fr.
    const devbox = fx.machine.terminals.find((t) => t.address === "devbox/t8")!;
    devbox.labels = { ...devbox.labels, "claude.transcript": `/home/dev/.claude/projects/-code/${REMOTE_RUNNING}.jsonl` };
    fx.machine.remotes!.push({ name: "bare", state: "connected", installed: [], spaces: [] });

    table = scriptedRunner({
      ...TOOLS,
      [JOBS]: jobs(),
      [REPO_LIST]: JSON.stringify([{ id: "r1", name: "app", path: app, is_git: true, default_branch: "main", branch: "main", last_accessed: null, sessions: 1 }]),
      [`git -C ${app} worktree list --porcelain`]: worktreeList(app),
      ...gitReads(app, { common: join(app, ".git"), head: "refs/heads/main" }),
      ...gitReads(join(home, "other"), { common: join(home, "other", ".git"), head: "refs/heads/feat/x", counts: "1\t0" }),
      "fr --json --limit 1": "{}",
      "fr --json --no-refresh --limit 150 login": found([session(TRANSCRIPT_PARENT, app), session(LOCAL_OTHER, join(home, "plain"))]),
      "fr --json --no-refresh --limit 1 --offset 1 --snippet login": found([session(LOCAL_OTHER, join(home, "plain"), { snippet: "» fix the login bug\n\n  Looking at auth.ts now." })]),
      [`ez --no-color --on-create none session new inbox-swipe -r ${app} --json --background`]: JSON.stringify({ id: "job1" }),
    });
    // The exec seam runs a command in a folder as `sh -c 'cd "$0" && exec "$@"' <cwd> <cmd> <args>`: unwrap it.
    const runner: CommandRunner = async (cmd, args, opts) => {
      if (cmd === "sh" && args[0] === "-c" && String(args[1]).startsWith('cd "$0"')) return table(args[3]!, args.slice(4), opts);
      return table(cmd, args, opts);
    };

    const notifierFeature: DataFeature = ({ host }) => {
      const store = new PushStore(host.state);
      const sender = { async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency) { sent.push({ deviceId, payload, urgency }); return []; } };
      const notifier = new Notifier({ core: host.core, store, sender, state: host.state, graceMs: () => 0, awayMs: () => 0, machineName: () => "testbox" });
      const commands = new CommandWatcher({ core: host.core, notifier, state: host.state, machineName: () => "testbox", settleMs: 10 });
      registerJobNotifier(host, notifier);
      commands.start();
      host.onStopping(() => commands.stop());
      (host as unknown as { e2eStore: PushStore }).e2eStore = store;
    };

    h = await dataHost({
      machine: fx.machine, env: { HOME: home }, runner, features: [...defaultFeatures, notifierFeature],
      scripts: {
        "machine.exec": ({ argv, on }: { argv: string[]; on?: string }) => {
          execLog.push({ argv, on });
          if (on === "bare") return { code: 127, stdout: "", stderr: `${argv[0]}: not found` };
          if (argv[0] === "test") return { code: argv[2] === "/home/dev/code" || argv[2] === "/home/dev/other" ? 0 : 1 };
          if (argv[0] === "git") return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
          if (argv[0] === "fr" && argv[1] === "--version") return "fr 2.20.0\n";
          if (argv[0] === "fr" && argv.includes("--no-refresh")) return found([session(REMOTE_RUNNING, "/home/dev/code"), session(REMOTE_OLD, "/home/dev/other")]);
          if (argv[0] === "fr") return "{}";
          return ENV;
        },
        "file.read": () => { throw new Error("no such file"); },
      },
    });
    (h.host as unknown as { e2eStore: PushStore }).e2eStore.subscribe(h.device.id, { endpoint: "https://push.example/phone", keys: { p256dh: "p", auth: "a" } }, "UA");
    await ezJobsOf(h.host)!.refresh(); // the first look seeds: nothing that exists now is reported
  };

  // The harness shuts its hosts down after every `it`, so the walkthrough is one `it` that runs the steps in order.
  const steps: [string, () => unknown][] = [];
  const step = (name: string, fn: () => unknown) => { steps.push([name, fn]); };

  afterAll(() => { chatsCache.clear(); });

  step("1. the snapshot lists the actions, the tools and what each machine can search", async () => {
    const r = await h.get("/api/data/snapshot");
    expect(r.status).toBe(200);
    expect([...r.json.actions].sort()).toEqual(["agent", "fork", "new-space", "resume", "watch"]);
    for (const t of ["ez", "fr", "gh", "git"]) expect(r.json.tools[t]).toMatchObject({ ok: true, state: "available" });
    expect(r.json.machine).toBe("testbox");
    expect(r.json).toMatchObject({ creates: [], jobs: [], watches: [] });
    expect(r.json.machineTools.testbox).toMatchObject({ reachable: true, fr: { ok: true } });
    expect(r.json.machineTools.devbox).toMatchObject({ reachable: true, fr: { ok: true } });
    expect(r.json.machineTools.bare.fr?.ok ?? false).toBe(false);
    expect((await h.get("/api/data/snapshot", null)).status).toBe(401);
  });

  step("2. the event stream starts with the snapshot, then streams the agent and its place", async () => {
    s = await h.stream("/api/data/events");
    expect(s.status).toBe(200);
    await waitFor(() => s.events.length > 0);
    expect(s.events[0]!.event).toBe("snapshot");
    expect(s.events[0]!.data.seq).toEqual(expect.any(Number));
    await waitFor(() => seen("agent").some((e) => e.data.key === "testbox/t3"));
    const agentEvent = seen("agent").find((e) => e.data.key === "testbox/t3")!;
    expect(agentEvent.data.value).toMatchObject({ session: TRANSCRIPT_PARENT, title: "Fix the login bug", modelName: "opus 5.5", branch: "main" });
    expect(JSON.stringify(s.events)).not.toContain("Done. I changed auth.ts."); // no reply text on the stream
    await waitFor(() => seen("place").some((e) => e.data.key === `testbox|${app}`));
    expect(seen("place").find((e) => e.data.key === `testbox|${app}`)!.data.value).toMatchObject({ branch: "main", linked: false });
    expect(s.events[0]!.data.machineTools.devbox).toMatchObject({ reachable: true, fr: { ok: true } });
    const seqs = s.events.map((e) => e.data.seq as number);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  step("3. peek answers the agent's last turn from its transcript", async () => {
    const r = await h.get("/api/agents/testbox/t3/peek");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ available: true, title: "Fix the login bug", prompt: "please fix the login bug", reply: "Done. I changed auth.ts.", modelName: "opus 5.5" });
    expect((await h.get("/api/agents/testbox/t4/peek")).json).toMatchObject({ available: false });
  });

  step("4. chats: this computer and a remote machine, each matched to its own terminals; a machine without fr says why", async () => {
    const here = await h.get("/api/chats?q=login");
    expect(here.status).toBe(200);
    expect(here.json.machine).toBe("testbox");
    expect(here.json.sessions.map((c: any) => [c.id, c.terminal])).toEqual([[TRANSCRIPT_PARENT, "t3"], [LOCAL_OTHER, null]]);

    const there = await h.get("/api/chats?machine=devbox&q=login");
    expect(there.status).toBe(200);
    expect(there.json.machine).toBe("devbox");
    expect(there.json.sessions.map((c: any) => [c.id, c.machine, c.terminal])).toEqual([[REMOTE_RUNNING, "devbox", "devbox/t8"], [REMOTE_OLD, "devbox", null]]);
    expect(execLog.find((e) => e.on === "devbox" && e.argv.includes("--no-refresh"))).toMatchObject({ argv: ["fr", "--json", "--no-refresh", "--limit", "150", "login"] });

    const bare = await h.get("/api/chats?machine=bare&q=login");
    expect(bare.status).toBe(503);
    expect(bare.json).toMatchObject({ unavailable: "fr", machine: "bare" });
    expect(String(bare.json.error)).toMatch(/fr/);
    expect((await h.get("/api/chats?machine=nowhere")).status).toBe(404);

    const preview = await h.get(`/api/chats/testbox/${LOCAL_OTHER}?q=login&offset=1`);
    expect(preview.status).toBe(200);
    expect(preview.json.turns).toEqual([{ role: "user", text: "fix the login bug" }, { role: "agent", text: "Looking at auth.ts now." }]);
  });

  step("5. new space with a new branch: creating, then the ez job finishes and the terminal starts as a fresh space, with a push and no document write", async () => {
    const r = await h.post("/api/actions/new-space", { requestId: "ns1", folder: app, tile: "claude", task: "fix login", branch: "inbox-swipe", parent: "s2" });
    expect(r).toMatchObject({ status: 200, json: { creating: "job1", space: expect.stringMatching(/^m/) } });
    newSpaceId = r.json.space;
    expect(h.core.callsOf("terminal.run")).toEqual([]); // waits for the job
    await waitFor(() => seen("create").some((e) => e.data.value?.state === "creating"));
    expect(seen("create").find((e) => e.data.value?.state === "creating")!.data).toMatchObject({ key: "job1", value: { id: "job1", branch: "inbox-swipe", repo: app, space: newSpaceId, state: "creating" } });
    expect((await h.get("/api/data/snapshot")).json.creates).toMatchObject([{ id: "job1", state: "creating" }]);

    // ez's job list changes between polls: running, then done.
    const job = { kind: "create", id: "job1", session_name: "inbox-swipe", repo_path: app };
    table.table[JOBS] = jobs({ ...job, status: "running", stage: "worktree" });
    await ezJobsOf(h.host)!.refresh();
    await waitFor(() => seen("jobs").some((e) => (e.data.value as any[]).length === 1));
    expect(seen("jobs").at(-1)!.data.value).toMatchObject([{ id: "job1", name: "inbox-swipe" }]);

    const made = join(home, "app-wt", "inbox-swipe");
    table.table[JOBS] = jobs({ ...job, status: "done", path: made });
    await ezJobsOf(h.host)!.refresh();
    await waitFor(() => seen("job-done").length === 1);
    expect(seen("job-done")[0]!.data).toMatchObject({ id: "job1", name: "inbox-swipe", path: made });
    await waitFor(() => seen("create").some((e) => e.data.value?.state === "ready"));
    const ready = seen("create").find((e) => e.data.value?.state === "ready")!.data.value;
    expect(ready).toMatchObject({ id: "job1", space: newSpaceId, terminal: expect.stringMatching(/^t\d+$/) });

    const [run] = h.core.callsOf("terminal.run");
    expect(run).toMatchObject({ keep: true, cwd: made });
    expect(run).not.toHaveProperty("on");
    expect(run.labels).toMatchObject({ "herdr.space": newSpaceId, "herdr.fresh": "phone", "herdr.seen": "0", "herdr.space.parent": "s2" });
    expect(run.labels).not.toHaveProperty("herdr.placed");
    expect(run.argv.slice(4)).toEqual(["claude", "fix login"]);

    await waitFor(() => sent.length === 1);
    expect(sent[0]).toMatchObject({ deviceId: h.device.id, payload: { t: "inbox-swipe is ready", u: `/#/space/testbox/${newSpaceId}`, tag: "ez/job1" } });
  });

  step("6. resume on the remote machine: it starts there (on), as a new space marked fresh", async () => {
    const r = await h.post("/api/actions/resume", { requestId: "rs1", machine: "devbox", id: REMOTE_OLD });
    expect(r).toMatchObject({ status: 200, json: { machine: "devbox", terminal: expect.stringMatching(/^devbox\/t\d+$/), space: expect.stringMatching(/^m/) } });
    const run = h.core.callsOf("terminal.run").find((p) => p.on === "devbox")!;
    expect(run).toMatchObject({ on: "devbox", cwd: "/home/dev/other", keep: true });
    expect(run.argv.slice(4)).toEqual(["kv", "--ai", "--", "claude", "--resume", REMOTE_OLD]); // devbox records no modes: a sidekick
    expect(run.labels).toMatchObject({ "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0" });
    expect(execLog.some((e) => e.on === "devbox" && e.argv.join(" ") === "test -d /home/dev/other")).toBe(true);
    // A chat that already runs on devbox is focused there, not started again.
    const again = await h.post("/api/actions/resume", { requestId: "rs2", machine: "devbox", id: REMOTE_RUNNING });
    expect(again.json).toEqual({ machine: "devbox", focus: "devbox/t8" });
    expect(h.core.callsOf("terminal.run").filter((p) => p.on === "devbox")).toHaveLength(1);
  });

  step("7. fork starts a tab beside the parent, named after its tab, with no new space and no document write", async () => {
    const before = h.core.callsOf("terminal.run").length;
    const forking = h.post("/api/actions/fork", { requestId: "fk1", address: "t3" });
    await waitFor(() => h.core.callsOf("terminal.run").length > before);
    const p = h.core.callsOf("terminal.run").at(-1)!;
    // The new Claude shows its transcript label once it starts; the host waits for it.
    const child = /HERDR_FORK_SESSION=([0-9a-f-]+)/.exec(p.argv.join(" "))?.[1];
    expect(child).toMatch(/^[0-9a-f-]{36}$/);
    const t = h.fake.m.terminals.find((x) => x.labels["herdr.tab"] === p.labels["herdr.tab"])!;
    t.labels = { ...t.labels, "claude.transcript": join(home, ".claude", "projects", "-app", `${child}.jsonl`) };
    h.fake.event("labels", t.address, { labels: t.labels, record: h.fake.record(t) });
    const r = await forking;
    expect(r).toMatchObject({ status: 200, json: { terminal: t.address, session: child, space: "s2" } });
    expect(p).toMatchObject({ keep: true, cwd: app, labels: { "herdr.space": "s2", "herdr.tab.name": "main ⑂", "herdr.seen": "0" } });
    expect(p.argv.slice(4)).toEqual(expect.arrayContaining(["--resume", TRANSCRIPT_PARENT, "--fork-session"]));
    for (const k of ["herdr.fresh", "herdr.placed", "herdr.space.name"]) expect(p.labels).not.toHaveProperty(k);
  });

  step("8. watch a terminal, then its command finishing pushes once", async () => {
    const w = await h.post("/api/notify/watch", { machine: "testbox", address: "t4" });
    expect(w).toMatchObject({ status: 200, json: { address: "t4", watching: true } });
    await waitFor(() => seen("watches").some((e) => JSON.stringify(e.data.value) === '["testbox/t4"]'));
    expect(h.core.callsOf("terminal.label")).toContainEqual({ terminal: "t4", labels: { "herdr.watch": "1" } });

    const t4 = h.fake.find("t4")!;
    t4.labels = { ...t4.labels, "notify.cmd": "just test", "notify.done": "1:0" };
    h.fake.event("labels", "t4", { labels: t4.labels, record: h.fake.record(t4) });
    await waitFor(() => sent.length === 2);
    expect(sent[1]).toMatchObject({ deviceId: h.device.id, urgency: "normal", payload: { b: "just test finished (exit 0)", u: "/#/t/testbox/t4", tag: "cmd/testbox/t4/1" } });
    // The same value again is not pushed twice.
    h.fake.event("labels", "t4", { labels: t4.labels, record: h.fake.record(t4) });
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(2);
  });

  step("9. the phone-made things reached the core as labeled terminals only: no document write, no focus", () => {
    const writes = h.core.callsOf("doc.set").filter((p) => p.name !== "herdr.pull-requests");
    expect(writes).toEqual([]);
    expect(h.core.calls.map((c) => c.method).filter((m) => /select|focus/.test(m))).toEqual([]);
    for (const p of h.core.callsOf("terminal.run")) expect(p.labels).not.toHaveProperty("herdr.placed");
  });

  step("10. revoking the device closes its stream and the next request is 401", async () => {
    h.pairing.devices.revoke(h.device.id);
    await h.host.http.closeStreamsOf(h.device.id);
    await s.closed;
    expect((await h.get("/api/data/snapshot")).status).toBe(401);
  });

  it("walks the data API from the snapshot to a command-done push", async () => {
    await setup();
    for (const [name, fn] of steps) {
      try { await fn(); } catch (e) { (e as Error).message = `step ${name}\n${(e as Error).message}`; throw e; }
    }
  }, 30_000);
});
