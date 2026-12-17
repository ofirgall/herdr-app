import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { State } from "../../src/state.ts";
import { Notifier } from "../../src/push/notifier.ts";
import type { PushPayload, Urgency } from "../../src/push/send.ts";
import { PushStore } from "../../src/push/store.ts";
import { tmpDir } from "../helpers.ts";
import { ScriptedCore, agentRecord } from "./push-helpers.ts";

interface Sent { deviceId: string; payload: PushPayload; urgency: Urgency }

let dir: string;
let sent: Sent[];
let notifiers: Notifier[];

beforeEach(() => { vi.useFakeTimers(); dir = tmpDir(); sent = []; notifiers = []; });
afterEach(() => { for (const n of notifiers) n.stop(); vi.useRealTimers(); });

const SUB = { endpoint: "https://push.example/a", keys: { p256dh: "p", auth: "a" } };

function setup(core: ScriptedCore, prefs: Record<string, object> = { phone: {} }, extra: Partial<ConstructorParameters<typeof Notifier>[0]> = {}) {
  const state = new State({ dir });
  const store = new PushStore(state);
  for (const [id, p] of Object.entries(prefs)) {
    store.subscribe(id, { ...SUB, endpoint: `${SUB.endpoint}/${id}` }, "UA");
    store.setPrefs(id, p);
  }
  const sender = { async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency) { sent.push({ deviceId, payload, urgency }); return []; } };
  const n = new Notifier({ core, store, sender, state, graceMs: () => 10_000, machineName: () => "mac", ...extra });
  notifiers.push(n);
  n.start();
  return { n, store, state };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("needs you", () => {
  it("pushes once after the grace period", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core);
    core.status("t1", "blocked");
    await wait(9_000);
    expect(sent).toHaveLength(0);
    await wait(1_500);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ deviceId: "phone", urgency: "high", payload: { t: "claude · proj needs you", tag: "mac/t1", n: 1 } });
    await wait(60_000);
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when it is answered within the grace period", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core);
    core.status("t1", "blocked");
    await wait(5_000);
    core.status("t1", "working");
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });

  it("an agent that goes blocked, working, blocked again pushes again with the same tag", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working", { turn: 1 })]);
    setup(core);
    core.status("t1", "blocked");
    await wait(10_500);
    core.status("t1", "working");
    await wait(1_000);
    core.status("t1", "blocked");
    await wait(10_500);
    expect(sent.map((s) => s.payload.tag)).toEqual(["mac/t1", "mac/t1"]);
  });

  it("a device with Needs you off gets nothing", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(core, { phone: { needsYou: false }, tablet: {} });
    await wait(10_500);
    expect(sent.map((s) => s.deviceId)).toEqual(["tablet"]);
  });

  it("ignores plain terminals and finished ones", async () => {
    const core = new ScriptedCore([{ address: "t9", state: "live", status: null, turn: 0 }, agentRecord("t2", "blocked", { state: "finished" })]);
    setup(core);
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });

  it("a blocked agent already there at start is pushed after the grace period (nothing saved yet)", async () => {
    const core = new ScriptedCore([agentRecord("vps/t7", "error")]);
    setup(core);
    await wait(10_500);
    expect(sent[0]!.payload.tag).toBe("vps/t7");
  });
});

describe("finished", () => {
  it("is off by default", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core);
    core.status("t1", "idle");
    core.turn("t1", 1);
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });

  it("with Finished on pushes after the grace period, normal urgency", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core, { phone: { finished: true } });
    core.status("t1", "idle");
    core.turn("t1", 1);
    await wait(9_000);
    expect(sent).toHaveLength(0);
    await wait(1_500);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ urgency: "normal", payload: { t: "claude · proj finished", tag: "mac/t1", n: 1 } });
  });

  it("is skipped when the person saw it on the desktop within the grace period", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working", { turn: 4, labels: { "herdr.seen": "4" } })]);
    setup(core, { phone: { finished: true } });
    core.status("t1", "idle");
    core.turn("t1", 5);
    await wait(4_000);
    core.labels("t1", { "herdr.seen": "5" });
    await wait(20_000);
    expect(sent).toHaveLength(0);
  });

  it("a turn that ended while blocked is not a finish", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked", { turn: 1 })]);
    setup(core, { phone: { finished: true, needsYou: false } });
    core.turn("t1", 2);
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });

  it("pushes once per finished turn", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core, { phone: { finished: true } });
    for (const turn of [1, 2]) {
      core.status("t1", "working");
      core.status("t1", "idle");
      core.turn("t1", turn);
      await wait(10_500);
    }
    expect(sent).toHaveLength(2);
    await wait(60_000);
    expect(sent).toHaveLength(2);
  });
});

describe("core restart", () => {
  it("a reconnect snapshot with the agent still blocked sends no second push", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(core);
    await wait(10_500);
    expect(sent).toHaveLength(1);
    core.snapshot([agentRecord("t1", "blocked")]);
    await wait(60_000);
    expect(sent).toHaveLength(1);
  });

  it("a reconnect during the grace period still sends exactly one push", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(core);
    await wait(4_000);
    core.snapshot([agentRecord("t1", "blocked")]);
    await wait(10_000);
    expect(sent).toHaveLength(1);
  });

  it("a restarted notifier with the same state folder does not push again", async () => {
    const first = new ScriptedCore([agentRecord("t1", "blocked")]);
    const { n } = setup(first);
    await wait(10_500);
    expect(sent).toHaveLength(1);
    n.stop();
    const second = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(second);
    await wait(60_000);
    expect(sent).toHaveLength(1);
  });

  it("after a restart, working and then blocked again is a new episode", async () => {
    const first = new ScriptedCore([agentRecord("t1", "blocked")]);
    const { n } = setup(first);
    await wait(10_500);
    n.stop();
    const second = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(second);
    second.status("t1", "working");
    second.status("t1", "blocked");
    await wait(10_500);
    expect(sent).toHaveLength(2);
  });

  it("finished is not pushed for a turn that was done before the snapshot", async () => {
    const core = new ScriptedCore([agentRecord("t1", "idle", { turn: 3 })]);
    setup(core, { phone: { finished: true } });
    core.snapshot([agentRecord("t1", "idle", { turn: 3 })]);
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });

  it("a removed terminal's timers stop", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked")]);
    setup(core);
    await wait(3_000);
    core.remove("t1");
    await wait(30_000);
    expect(sent).toHaveLength(0);
  });
});

describe("badge", () => {
  it("counts needs-you agents, plus finished and unseen ones when the device has Finished on", () => {
    const core = new ScriptedCore([
      agentRecord("t1", "blocked"),
      agentRecord("t2", "error"),
      agentRecord("t3", "working"),
      agentRecord("t4", "idle", { turn: 2, labels: { "herdr.seen": "1" } }),
      agentRecord("t5", "idle", { turn: 2, labels: { "herdr.seen": "2" } }),
      agentRecord("vps/t6", "idle", { turn: 1 }),
      { address: "t8", state: "live", status: null },
    ]);
    const { n } = setup(core);
    expect(n.badgeFor({ needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true })).toBe(2);
    expect(n.badgeFor({ needsYou: true, finished: true, hideText: false, commandDone: true, ezJobs: true })).toBe(4);
  });

  it("answering one of two agents lowers the count", () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked"), agentRecord("t2", "blocked")]);
    const { n } = setup(core);
    core.status("t1", "working");
    expect(n.badgeFor({ needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true })).toBe(1);
  });

  it("each push carries that device's own count", async () => {
    const core = new ScriptedCore([agentRecord("t1", "blocked"), agentRecord("t2", "idle", { turn: 1 })]);
    setup(core, { a: {}, b: { finished: true } });
    await wait(10_500);
    expect(Object.fromEntries(sent.filter((s) => s.payload.tag === "mac/t1").map((s) => [s.deviceId, s.payload.n]))).toEqual({ a: 1, b: 2 });
  });
});

describe("away from the computer", () => {
  // The computer's last input, on the fake clock: idle = now - lastInput.
  let lastInput = 0;
  const input = () => { lastInput = Date.now(); };
  const away = (ms = 60_000, idle: () => Promise<number | null> = async () => Date.now() - lastInput) => ({ awayMs: () => ms, idleMs: idle });

  it("holds a needs-you push while someone uses the computer, and sends once it has been idle a minute", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core, { phone: {} }, away());
    input();
    core.status("t1", "blocked");
    await wait(5_000);
    input(); // typing at 5 s
    await wait(30_000); // grace ended at 10 s: held
    input(); // still typing at 35 s
    await wait(59_000); // 94 s: idle 59 s
    expect(sent).toHaveLength(0);
    await wait(2_500); // idle passes 60 s
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload.tag).toBe("mac/t1");
    await wait(120_000);
    expect(sent).toHaveLength(1);
  });

  it("drops a held push when the agent is answered at the computer", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    setup(core, { phone: {} }, away());
    input();
    core.status("t1", "blocked");
    await wait(20_000);
    core.status("t1", "working");
    await wait(120_000);
    expect(sent).toHaveLength(0);
  });

  it("sends after the grace period when nobody has touched the computer for a minute", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    lastInput = Date.now() - 120_000;
    setup(core, { phone: {} }, away());
    core.status("t1", "blocked");
    await wait(10_500);
    expect(sent).toHaveLength(1);
  });

  it("sends as usual when the idle time is unknown, or the check is off", async () => {
    const a = new ScriptedCore([agentRecord("t1", "working")]);
    setup(a, { phone: {} }, away(60_000, async () => null));
    input();
    a.status("t1", "blocked");
    await wait(10_500);
    expect(sent).toHaveLength(1);
    sent.length = 0;
    notifiers.splice(0).forEach((n) => n.stop());
    dir = tmpDir();
    const b = new ScriptedCore([agentRecord("t2", "working")]);
    setup(b, { phone: {} }, away(0));
    input();
    b.status("t2", "blocked");
    await wait(10_500);
    expect(sent).toHaveLength(1);
  });

  it("holds a finished push too, and drops it once the turn is seen on the desktop", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working", { turn: 4, labels: { "herdr.seen": "4" } })]);
    setup(core, { phone: { finished: true } }, away());
    input();
    core.status("t1", "idle");
    core.turn("t1", 5);
    await wait(30_000);
    expect(sent).toHaveLength(0);
    core.labels("t1", { "herdr.seen": "5" });
    await wait(120_000);
    expect(sent).toHaveLength(0);
  });
});

describe("conversations and asks (the viewer module)", () => {
  type Info = ReturnType<NonNullable<ConstructorParameters<typeof Notifier>[0]["conversation"]>>;
  const withConv = (info: Info) => ({ conversation: () => info });

  async function blocked(info: Info | undefined, prefs: Record<string, object> = { phone: { finished: true } }) {
    const core = new ScriptedCore([agentRecord("t1", "working", { title: "last line", turn: 1 })]);
    setup(core, prefs, info === undefined ? {} : withConv(info));
    core.status("t1", "blocked");
    await wait(10_500);
    return sent.at(-1)!;
  }

  it("a question push says the question and opens the conversation with its form", async () => {
    const p = await blocked({ conversation: { available: true }, ask: { id: "toolu_1", summary: "Which auth method?" } });
    expect(p.payload).toMatchObject({ b: "Which auth method?", u: "/#/c/mac/t1?ask=toolu_1", tag: "mac/t1" });
  });

  it("a Claude agent with a conversation and no open ask opens the conversation", async () => {
    const p = await blocked({ conversation: { available: true } });
    expect(p.payload.u).toBe("/#/c/mac/t1");
    expect(p.payload.b).toBe("last line");
  });

  it("an agent without a conversation, or with no viewer module, opens its terminal", async () => {
    expect((await blocked({ conversation: { available: false } })).payload.u).toBe("/#/t/mac/t1");
    sent.length = 0; notifiers.splice(0).forEach((n) => n.stop());
    expect((await blocked(undefined)).payload.u).toBe("/#/t/mac/t1");
    sent.length = 0; notifiers.splice(0).forEach((n) => n.stop());
    expect((await blocked(undefined)).payload.b).toBe("last line");
  });

  it("an ask without a conversation still gives its summary as the body, and the terminal as the screen", async () => {
    const p = await blocked({ conversation: { available: false }, ask: { id: "x", summary: "Plan ready for review" } });
    expect(p.payload).toMatchObject({ b: "Plan ready for review", u: "/#/t/mac/t1" });
  });

  it("long summaries are cut to 120 characters", async () => {
    const p = await blocked({ conversation: { available: true }, ask: { id: "x", summary: "q".repeat(300) } });
    expect(p.payload.b.length).toBeLessThanOrEqual(120);
  });

  it("Hide agent text carries no question, program or folder; the URL still opens the right screen", async () => {
    const p = await blocked({ conversation: { available: true }, ask: { id: "toolu_1", summary: "Which secret auth method?" } }, { phone: { hideText: true } });
    expect(p.payload).toEqual({ t: "An agent needs you", b: "", u: "/#/c/mac/t1?ask=toolu_1", tag: "mac/t1", n: 1 });
    expect(JSON.stringify(p.payload)).not.toMatch(/secret|claude|proj/);
  });

  it("a finished push opens the conversation too (never with an ask), and keeps its tag", async () => {
    const core = new ScriptedCore([agentRecord("t1", "working", { turn: 1 })]);
    setup(core, { phone: { finished: true, needsYou: false } }, withConv({ conversation: { available: true }, ask: { id: "x", summary: "stale" } }));
    core.status("t1", "idle");
    core.turn("t1", 2);
    await wait(10_500);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ u: "/#/c/mac/t1", tag: "mac/t1" });
    expect(sent[0]!.payload.b).not.toBe("stale");
  });

  it("a remote agent's address keeps its prefix in the URL", async () => {
    const core = new ScriptedCore([agentRecord("devbox/t2", "working", { turn: 1 })]);
    setup(core, { phone: {} }, withConv({ conversation: { available: true }, ask: { id: "a", summary: "ok?" } }));
    core.status("devbox/t2", "blocked");
    await wait(10_500);
    expect(sent[0]!.payload).toMatchObject({ u: "/#/c/mac/devbox%2Ft2?ask=a", tag: "devbox/t2" });
  });
});
