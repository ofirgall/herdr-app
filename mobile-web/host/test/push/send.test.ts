import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { State } from "../../src/state.ts";
import { VapidKeys, localSubject } from "../../src/push/keys.ts";
import { Notifier } from "../../src/push/notifier.ts";
import { Sender, topicOf, type PushPayload } from "../../src/push/send.ts";
import { PushStore } from "../../src/push/store.ts";
import { tmpDir } from "../helpers.ts";
import { FakeBrowser, FakePushService, ScriptedCore, agentRecord } from "./push-helpers.ts";

let service: FakePushService;
beforeEach(async () => { service = await new FakePushService().start(); });
afterEach(async () => { await service.stop(); });

function setup() {
  const state = new State({ dir: tmpDir() });
  const keys = new VapidKeys(state, "testhost");
  const store = new PushStore(state);
  const sender = new Sender({ keys, store });
  return { state, keys, store, sender };
}

const sub = (b: FakeBrowser, name: string) => ({ endpoint: service.endpoint(name), keys: b.keys() });
const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 10)); }
};

describe("Sender", () => {
  it("encrypts a payload the subscription can read, with TTL, urgency, topic and VAPID", async () => {
    const { store, sender, keys } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "a"), "UA");
    const payload: PushPayload = { t: "claude · proj needs you", b: "Allow?", u: "/#/t/mac/t1", tag: "mac/t1", n: 2 };
    const [r] = await sender.sendToDevice("dev1", payload, "high");
    expect(r).toMatchObject({ ok: true, status: 201 });
    const got = service.received[0]!;
    expect(JSON.parse(b.decrypt(got.body))).toEqual(payload);
    expect(got.headers.ttl).toBe("3600");
    expect(got.headers.urgency).toBe("high");
    expect(got.headers.topic).toBe(topicOf("mac/t1"));
    expect(got.headers.topic!.length).toBeLessThanOrEqual(32);
    expect(got.headers["content-encoding"]).toBe("aes128gcm");
    expect(got.headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect(got.headers.authorization).toContain(keys.get().publicKey);
    expect(store.subscriptions("dev1")[0]!.lastOkAt).toBeTypeOf("number");
  });

  it("a 410 removes that subscription and keeps the device's other one", async () => {
    const { store, sender } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "old"), "UA1");
    store.subscribe("dev1", sub(b, "new"), "UA2");
    service.answer = (path) => (path.endsWith("/old") ? 410 : 201);
    const res = await sender.sendToDevice("dev1", { t: "x", b: "", u: "/", tag: "t", n: 0 }, "normal");
    expect(res.map((r) => [r.status, r.removed])).toEqual([[410, true], [201, false]]);
    expect(store.subscriptions("dev1").map((s) => s.endpoint)).toEqual([service.endpoint("new")]);
  });

  it("a 404 removes too, other errors keep the subscription and record the error", async () => {
    const { store, sender } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "a"), "UA");
    service.answer = () => 404;
    await sender.sendToDevice("dev1", { t: "x", b: "", u: "/", tag: "t", n: 0 }, "normal");
    expect(store.subscriptions("dev1")).toEqual([]);
    store.subscribe("dev1", sub(b, "b"), "UA");
    service.answer = () => 500;
    const [r] = await sender.sendToDevice("dev1", { t: "x", b: "", u: "/", tag: "t", n: 0 }, "normal");
    expect(r).toMatchObject({ ok: false, status: 500, removed: false });
    expect(store.subscriptions("dev1")).toHaveLength(1);
    expect(store.lastError.get(service.endpoint("b"))!.message).toContain("500");
  });
});

describe("notification content (end to end through the notifier)", () => {
  async function run(prefs: object, rec = agentRecord("t1", "blocked", { title: "proj shell", cwd: "/home/me/secret-folder", status: { state: "blocked", app: "claude-code", message: "Allow rm -rf?" } })) {
    const { state, store, sender } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "a"), "UA");
    store.setPrefs("dev1", prefs);
    const core = new ScriptedCore([rec]);
    const n = new Notifier({ core, store, sender, state, graceMs: () => 20, machineName: () => "mac" });
    n.start();
    await until(() => service.received.length > 0);
    n.stop();
    return { b, got: service.received[0]!, core };
  }

  it("needs-you names the program and the place, with the last line", async () => {
    const { b, got } = await run({});
    expect(JSON.parse(b.decrypt(got.body))).toEqual({ t: "claude · secret-folder needs you", b: "Allow rm -rf?", u: "/#/t/mac/t1", tag: "mac/t1", n: 1 });
    expect(got.headers.urgency).toBe("high");
  });

  it("uses the space name when the layout knows the terminal, and the title when there is no message", async () => {
    const { state, store, sender } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "a"), "UA");
    const core = new ScriptedCore([agentRecord("vps/t7", "error", { title: "x".repeat(300) })]);
    core.doc = { spaces: [{ id: "s", name: "Backend", folder: "/srv", tabs: [{ id: "tb", name: "t", root: { type: "block", content: { terminal: "t7" } } }] }] };
    new Notifier({ core, store, sender, state, graceMs: () => 20, machineName: () => "mac" }).start();
    await until(() => service.received.length > 0);
    const p = JSON.parse(b.decrypt(service.received[0]!.body));
    expect(p.t).toBe("claude · Backend needs you");
    expect(p.b).toHaveLength(120);
    expect(p.tag).toBe("vps/t7");
    expect(p.u).toBe("/#/t/mac/vps%2Ft7");
  });

  it("finished goes with normal urgency", async () => {
    const { state, store, sender } = setup();
    const b = new FakeBrowser();
    store.subscribe("dev1", sub(b, "a"), "UA");
    store.setPrefs("dev1", { finished: true, needsYou: false });
    const core = new ScriptedCore([agentRecord("t1", "working")]);
    new Notifier({ core, store, sender, state, graceMs: () => 20, machineName: () => "mac" }).start();
    core.status("t1", "idle");
    core.turn("t1", 1);
    await until(() => service.received.length > 0);
    const got = service.received[0]!;
    expect(JSON.parse(b.decrypt(got.body))).toMatchObject({ t: "claude · proj finished", tag: "mac/t1", n: 1 });
    expect(got.headers.urgency).toBe("normal");
  });

  it("hide agent text leaves no program, folder or output in the payload", async () => {
    const { b, got } = await run({ hideText: true });
    const text = b.decrypt(got.body);
    expect(JSON.parse(text)).toEqual({ t: "An agent needs you", b: "", u: "/#/t/mac/t1", tag: "mac/t1", n: 1 });
    for (const secret of ["claude", "secret-folder", "Allow", "proj"]) expect(text).not.toContain(secret);
  });
});

describe("subject Apple accepts", () => {
  it("a mailto on a local name gives way to the host's https URL; a public one or settings.json's stays", () => {
    const state = new State({ dir: tmpDir() });
    let url: string | null = "https://mac.tail1.ts.net";
    const keys = new VapidKeys(state, "Mac.local", Date.now, () => url);
    expect(keys.get().subject).toBe("mailto:herdr-mobile@Mac.local");
    expect(keys.details().subject).toBe("https://mac.tail1.ts.net");
    url = null;
    expect(keys.details().subject).toBe("mailto:herdr-mobile@Mac.local");
    url = "https://mac.tail1.ts.net";
    keys.setSubject("mailto:me@example.com");
    expect(keys.details().subject).toBe("mailto:me@example.com");
    for (const s of ["mailto:a@localhost", "mailto:a@box", "mailto:a@x.lan", "mailto:a@x.internal"]) expect(localSubject(s)).toBe(true);
    expect(localSubject("mailto:a@example.com")).toBe(false);
    expect(localSubject("https://x.ts.net")).toBe(false);
  });
});
