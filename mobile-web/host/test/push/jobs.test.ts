import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createsFeature } from "../../src/data/actions/creates.ts";
import { newSpaceFeature } from "../../src/data/actions/new-space.ts";
import { ezJobsFeature, ezJobsOf } from "../../src/data/ez-jobs.ts";
import { Notifier } from "../../src/push/notifier.ts";
import { jobPushFeature, registerJobNotifier, type JobNotifier } from "../../src/push/jobs.ts";
import type { PushPayload, Urgency } from "../../src/push/send.ts";
import { PushStore } from "../../src/push/store.ts";
import { waitFor } from "../data/helpers.ts";
import { scriptedRunner, TOOLS } from "../data/project-helpers.ts";
import { actionHost, fixture, type Fixture } from "../data/actions/fixture.ts";

const JOBS = "ez --no-color job list --json";
const job = (o: Record<string, unknown>) => ({ kind: "create", repo_path: "/w/app", ...o });
const jobs = (...j: object[]) => JSON.stringify({ dir: "/jobs", jobs: j });
const SUB = { endpoint: "https://push.example/a", keys: { p256dh: "p", auth: "a" } };

interface Sent { deviceId: string; payload: PushPayload; urgency: Urgency }

async function setup(prefs: Record<string, object> = { phone: {} }, o: { fx?: Fixture; table?: Record<string, any>; notifier?: (real: Notifier) => JobNotifier } = {}) {
  const fx = o.fx ?? fixture();
  mkdirSync(join(fx.home, "plain"), { recursive: true });
  const runner = scriptedRunner({ ...TOOLS, [JOBS]: jobs(), ...(o.table ?? {}) });
  // The exec seam runs a command in a folder as `sh -c 'cd "$0" && exec "$@"' <cwd> <cmd> <args>`: unwrap it.
  const unwrapped = (async (cmd: string, args: string[], opts: any) => (cmd === "sh" && args[0] === "-c" && String(args[1]).startsWith('cd "$0"') ? runner(args[3]!, args.slice(4), opts) : runner(cmd, args, opts))) as typeof runner;
  const { h } = await actionHost({ fx, runner: unwrapped, features: [ezJobsFeature, createsFeature, jobPushFeature, newSpaceFeature] });
  const sent: Sent[] = [];
  const store = new PushStore(h.host.state);
  for (const [id, p] of Object.entries(prefs)) { store.subscribe(id, { ...SUB, endpoint: `${SUB.endpoint}/${id}` }, "UA"); store.setPrefs(id, p); }
  const sender = { async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency) { sent.push({ deviceId, payload, urgency }); return []; } };
  const real = new Notifier({ core: h.host.core, store, sender, state: h.host.state, graceMs: () => 10_000, machineName: () => "testbox" });
  registerJobNotifier(h.host, o.notifier ? o.notifier(real) : real);
  await ezJobsOf(h.host)!.refresh(); // seeds
  const set = async (...j: object[]) => { runner.table[JOBS] = jobs(...j); await ezJobsOf(h.host)!.refresh(); };
  return { h, fx, sent, set, runner };
}

describe("ez job pushes", () => {
  it("a finished job the host did not make: '<name> is ready', Spaces, tag ez/<id>", async () => {
    const { sent, set } = await setup();
    await set(job({ id: "j1", status: "done", session_name: "inbox-swipe", path: "/w/app-wt/inbox-swipe" }));
    await waitFor(() => sent.length === 1);
    expect(sent[0]).toMatchObject({ deviceId: "phone", urgency: "normal", payload: { t: "inbox-swipe is ready", b: "Its space is open on testbox.", u: "/#/spaces", tag: "ez/j1" } });
  });

  it("a finished job the host made opens that space's screen", async () => {
    const fx = fixture();
    const main = join(fx.home, "app");
    mkdirSync(main, { recursive: true });
    const { h, sent, set } = await setup({ phone: {} }, { fx, table: {
      [`git -C ${main} worktree list --porcelain`]: `worktree ${main}\nHEAD a\nbranch refs/heads/main\n`,
      "ez --no-color repo list --json --sort lru": JSON.stringify([{ id: "r1", name: "app", path: main, is_git: true, default_branch: "main", branch: "main", last_accessed: null, sessions: 1 }]),
      [`ez --no-color --on-create none session new feat -r ${main} --json --background`]: JSON.stringify({ id: "j2" }),
    } });
    const r = await h.post("/api/actions/new-space", { requestId: "1", folder: main, tile: "claude", branch: "feat" });
    expect(r.json.creating).toBe("j2");
    await set(job({ id: "j2", status: "done", session_name: "feat", repo_path: main, path: "/w/app-wt/feat" }));
    await waitFor(() => sent.length === 1);
    expect(sent[0]!.payload).toMatchObject({ t: "feat is ready", u: `/#/space/testbox/${r.json.space}`, tag: "ez/j2" });
  });

  it("a failed job: \"Couldn't create <name>\" with ez's error, else the generic line; URL is the Inbox (#/inbox)", async () => {
    const { sent, set } = await setup();
    await set(job({ id: "j3", status: "failed", session_name: "inbox-swipe", error: "branch exists" }), job({ id: "j4", status: "failed", session_name: "x" }));
    await waitFor(() => sent.length === 2);
    expect(sent.map((s) => s.payload)).toMatchObject([
      { t: "Couldn't create inbox-swipe", b: "branch exists", u: "/#/inbox", tag: "ez/j3" },
      { t: "Couldn't create x", b: "The ez job failed.", u: "/#/inbox", tag: "ez/j4" },
    ]);
  });

  it("devices with ezJobs off get nothing; hideText hides the name", async () => {
    const { sent, set } = await setup({ off: { ezJobs: false }, quiet: { hideText: true }, plain: {} });
    await set(job({ id: "j5", status: "done", session_name: "secret", path: "/w/s" }));
    await waitFor(() => sent.length === 2);
    expect(sent.map((s) => s.deviceId).sort()).toEqual(["plain", "quiet"]);
    expect(sent.find((s) => s.deviceId === "quiet")!.payload).toMatchObject({ t: "A project is ready", b: "" });
    expect(sent.find((s) => s.deviceId === "plain")!.payload.t).toBe("secret is ready");
  });

  it("jobs that ended before the host first looked make no push, and a job is pushed once", async () => {
    const fx = fixture();
    const old = [job({ id: "old1", status: "done", session_name: "o", path: "/w/o" }), job({ id: "old2", status: "failed", session_name: "p", error: "x" })];
    const runner = scriptedRunner({ ...TOOLS, [JOBS]: jobs(...old) });
    const { h } = await actionHost({ fx, runner, features: [ezJobsFeature, createsFeature, jobPushFeature] });
    const sent: Sent[] = [];
    const store = new PushStore(h.host.state);
    store.subscribe("phone", SUB, "UA");
    const n = new Notifier({ core: h.host.core, store, sender: { async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency) { sent.push({ deviceId, payload, urgency }); return []; } }, state: h.host.state, graceMs: () => 1, machineName: () => "testbox" });
    registerJobNotifier(h.host, n);
    await ezJobsOf(h.host)!.refresh();
    await ezJobsOf(h.host)!.refresh();
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toEqual([]);
    runner.table[JOBS] = jobs(...old, job({ id: "new1", status: "done", session_name: "n", path: "/w/n" }));
    await ezJobsOf(h.host)!.refresh();
    await ezJobsOf(h.host)!.refresh();
    await waitFor(() => sent.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(1);
  });

  it("waits while someone is at the computer, then sends", async () => {
    let waits = [30, 0];
    const { sent, set } = await setup({ phone: {} }, { notifier: (real) => ({ deliver: real.deliver.bind(real), atComputer: async () => waits.shift() ?? 0 }) });
    await set(job({ id: "j6", status: "done", session_name: "late", path: "/w/l" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toEqual([]);
    await waitFor(() => sent.length === 1);
    expect(waits).toEqual([]);
  });

  it("without a registered notifier (pushes off) nothing is sent and nothing breaks", async () => {
    const fx = fixture();
    const runner = scriptedRunner({ ...TOOLS, [JOBS]: jobs() });
    const { h } = await actionHost({ fx, runner, features: [ezJobsFeature, createsFeature, jobPushFeature] });
    await ezJobsOf(h.host)!.refresh();
    runner.table[JOBS] = jobs(job({ id: "z", status: "done", session_name: "z", path: "/w/z" }));
    await ezJobsOf(h.host)!.refresh();
    expect((await h.get("/api/data/snapshot")).status).toBe(200);
  });
});
