import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { State } from "../../src/state.ts";
import { CommandWatcher } from "../../src/push/commands.ts";
import { Notifier } from "../../src/push/notifier.ts";
import type { PushPayload, Urgency } from "../../src/push/send.ts";
import { PushStore } from "../../src/push/store.ts";
import { tmpDir } from "../helpers.ts";
import { ScriptedCore, agentRecord } from "./push-helpers.ts";

let dir: string;
let sent: { deviceId: string; payload: PushPayload; urgency: Urgency }[];
let stop: (() => void)[];

beforeEach(() => { vi.useFakeTimers(); dir = tmpDir(); sent = []; stop = []; });
afterEach(() => { for (const f of stop) f(); vi.useRealTimers(); });

const SUB = { endpoint: "https://push.example/a", keys: { p256dh: "p", auth: "a" } };
const term = (address: string, labels: Record<string, string> = {}) => agentRecord(address, "idle", { labels, status: undefined });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const LAYOUT = { spaces: [{ id: "s1", name: "herdr-app", folder: "/x", tabs: [{ id: "tab1", name: "3", root: { type: "block", content: { terminal: "t1" } } }] }] };

function setup(core: ScriptedCore, o: { prefs?: Record<string, object>; idleMs?: () => Promise<number | null>; awayMs?: number } = {}) {
  const state = new State({ dir });
  const store = new PushStore(state);
  for (const [id, p] of Object.entries(o.prefs ?? { phone: {} })) {
    store.subscribe(id, { ...SUB, endpoint: `${SUB.endpoint}/${id}` }, "UA");
    store.setPrefs(id, p);
  }
  const sender = { async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency) { sent.push({ deviceId, payload, urgency }); return []; } };
  const notifier = new Notifier({ core, store, sender, state, graceMs: () => 10_000, machineName: () => "mac", awayMs: () => o.awayMs ?? 0, ...(o.idleMs ? { idleMs: o.idleMs } : {}) });
  const w = new CommandWatcher({ core, notifier, state, machineName: () => "mac" });
  w.start();
  stop.push(() => w.stop());
  return { w, state };
}

const finish = (core: ScriptedCore, address: string, seq: string, exit = "0", cmd = "just test") => {
  core.labels(address, { "notify.cmd": cmd, "notify.done": `${seq}:${exit}` });
};
const withLabels = (core: ScriptedCore, address: string, labels: Record<string, string>) => core.labels(address, labels);

describe("command done pushes", () => {
  it("pushes the space|tab title, the command and the exit code, and opens the terminal", async () => {
    const core = new ScriptedCore([term("t1")]);
    core.doc = LAYOUT;
    setup(core);
    finish(core, "t1", "1");
    await wait(500);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ deviceId: "phone", urgency: "normal", payload: { t: "herdr-app|3", b: "just test finished (exit 0)", u: "/#/t/mac/t1", tag: "cmd/mac/t1/1", n: 0 } });
  });

  it("a label set and cleared in the next event still pushes once", async () => {
    const core = new ScriptedCore([term("t1")]);
    setup(core);
    finish(core, "t1", "4", "1", "npm run build");
    withLabels(core, "t1", {});
    await wait(5_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ t: "herdr|t1", b: "npm run build finished (exit 1)", tag: "cmd/mac/t1/4" });
  });

  it("the same value is not pushed again; a new sequence is", async () => {
    const core = new ScriptedCore([term("t1")]);
    setup(core);
    finish(core, "t1", "1");
    await wait(500);
    withLabels(core, "t1", {});
    finish(core, "t1", "1");
    await wait(500);
    expect(sent).toHaveLength(1);
    finish(core, "t1", "2");
    await wait(500);
    expect(sent.map((s) => s.payload.tag)).toEqual(["cmd/mac/t1/1", "cmd/mac/t1/2"]);
  });

  it("values already on the terminals at the first snapshot are not pushed, and a restart does not re-push", async () => {
    const labels = { "notify.cmd": "just test", "notify.done": "7:0" };
    const core = new ScriptedCore([term("t1", labels)]);
    setup(core);
    await wait(5_000);
    expect(sent).toHaveLength(0);
    finish(core, "t1", "8");
    await wait(500);
    expect(sent).toHaveLength(1);
    // restart: a new watcher over the same state, the terminal still carries 8
    const core2 = new ScriptedCore([term("t1", { "notify.cmd": "just test", "notify.done": "8:0" })]);
    setup(core2, { prefs: {} });
    await wait(5_000);
    expect(sent).toHaveLength(1);
  });

  it("hide-text gives 'A command finished' with an empty body", async () => {
    const core = new ScriptedCore([term("t1")]);
    setup(core, { prefs: { phone: { hideText: true } } });
    finish(core, "t1", "1");
    await wait(500);
    expect(sent[0]!.payload).toMatchObject({ t: "A command finished", b: "", tag: "cmd/mac/t1/1" });
  });

  it("only devices with commandDone on get it", async () => {
    const core = new ScriptedCore([term("t1")]);
    setup(core, { prefs: { a: { commandDone: false }, b: {} } });
    finish(core, "t1", "1");
    await wait(500);
    expect(sent.map((s) => s.deviceId)).toEqual(["b"]);
  });

  it("waits while someone uses the computer, then pushes", async () => {
    const core = new ScriptedCore([term("t1")]);
    let idle = 1_000;
    setup(core, { awayMs: 60_000, idleMs: async () => idle });
    finish(core, "t1", "1");
    await wait(10_000);
    expect(sent).toHaveLength(0);
    idle = 120_000;
    await wait(60_000);
    expect(sent).toHaveLength(1);
  });

  it("ignores another machine's terminals", async () => {
    const core = new ScriptedCore([term("vps/t1")]);
    setup(core);
    finish(core, "vps/t1", "1");
    await wait(5_000);
    expect(sent).toHaveLength(0);
  });
});
